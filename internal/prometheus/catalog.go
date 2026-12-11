package prometheus

import (
	"context"
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/itworx/pulse/internal/datasource"
	"github.com/itworx/pulse/internal/metriccatalog"
)

// Each expression uses the same series and matching labels as the seed binding.
// Aggregate before returning labels so per-CPU and per-device series stay upstream.
var catalogProbes = []struct{ id, expression, label, alias string }{
	{"node-exporter.cpu", `node_cpu_seconds_total{mode="idle"}`, "instance", "serverId"},
	{"node-exporter.memory", "node_memory_MemAvailable_bytes and node_memory_MemTotal_bytes", "instance", "serverId"},
	{"container.cpu", "container_cpu_usage_seconds_total", "name", "containerId"},
	{"container.memory", "container_memory_working_set_bytes", "name", "containerId"},
	{"smart.temperature", "smartctl_device_temperature", "device", "diskId"},
	{"storage.pool.capacity", "pulse_storage_pool_used_bytes and pulse_storage_pool_capacity_bytes", "pool", "poolId"},
	{"probe.duration", "probe_duration_seconds", "probe_id", "probeId"},
	{"probe.success", "probe_success", "probe_id", "probeId"},
}

var catalogScopeValue = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$`)

func catalogProbeQuery() string {
	parts := make([]string, 0, len(catalogProbes))
	for _, probe := range catalogProbes {
		parts = append(parts, fmt.Sprintf(`label_replace(topk(20, count by (%s) (%s)), "pulse_capability", %q, "", "")`, probe.label, probe.expression, probe.id))
	}
	return strings.Join(parts, " or ")
}

// CatalogObservations shares one bounded instant query between catalog readers.
func (c *Client) CatalogObservations(ctx context.Context) metriccatalog.Observations {
	c.catalogMu.Lock()
	defer c.catalogMu.Unlock()
	if time.Now().Before(c.catalogExpires) {
		return c.catalog
	}
	result, err := c.Query(ctx, catalogProbeQuery(), nil)
	var data struct {
		ResultType string `json:"resultType"`
		Result     []struct {
			Metric map[string]string `json:"metric"`
		} `json:"result"`
	}
	valid := err == nil && len(result.Warnings) == 0 && json.Unmarshal(result.Data, &data) == nil && data.ResultType == "vector" && data.Result != nil && len(data.Result) <= 20*len(catalogProbes)
	observation := metriccatalog.Observations{Scopes: make(map[string]metriccatalog.ScopeOptions)}
	for _, probe := range catalogProbes {
		state := datasource.CapabilityUnavailable
		options := metriccatalog.ScopeOptions{Key: probe.alias}
		if valid {
			state = datasource.CapabilityUnsupported
			for _, row := range data.Result {
				if row.Metric["pulse_capability"] == probe.id {
					state = datasource.CapabilityEnabled
					if value := row.Metric[probe.label]; catalogScopeValue.MatchString(value) {
						options.Values = append(options.Values, value)
					}
				}
			}
		}
		sort.Strings(options.Values)
		observation.Capabilities = append(observation.Capabilities, datasource.Capability{ID: probe.id, State: state, Version: "1"})
		observation.Scopes[probe.id] = options
	}
	if ctx.Err() == nil {
		c.catalog = observation
		c.catalogExpires = time.Now().Add(30 * time.Second)
	}
	return observation
}
