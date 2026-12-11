package container

import (
	"context"
	"errors"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	ContractVersion      = "v1"
	DefaultMaxContainers = 400
)

type Limits struct {
	MaxContainers, MaxPorts, MaxVolumes, MaxNetworks, MaxLabels, MaxPageSize int
	FreshnessMaxAge                                                          time.Duration
}

func (l Limits) withDefaults() Limits {
	if l.MaxContainers == 0 {
		// The v1 performance target remains 150 containers. Bounded growth margin
		// keeps a modestly larger host from invalidating the complete snapshot.
		l.MaxContainers = DefaultMaxContainers
	}
	if l.MaxPorts == 0 {
		l.MaxPorts = 32
	}
	if l.MaxVolumes == 0 {
		l.MaxVolumes = 32
	}
	if l.MaxNetworks == 0 {
		l.MaxNetworks = 32
	}
	if l.MaxLabels == 0 {
		l.MaxLabels = 64
	}
	if l.MaxPageSize == 0 {
		l.MaxPageSize = 100
	}
	if l.FreshnessMaxAge == 0 {
		l.FreshnessMaxAge = 60 * time.Second
	}
	return l
}
func (l Limits) Validate() error {
	if l.MaxContainers < 1 || l.MaxContainers > 1000 || l.MaxPorts < 1 || l.MaxPorts > 128 || l.MaxVolumes < 1 || l.MaxVolumes > 128 || l.MaxNetworks < 1 || l.MaxNetworks > 128 || l.MaxLabels < 1 || l.MaxLabels > 256 || l.MaxPageSize < 1 || l.MaxPageSize > 500 || l.FreshnessMaxAge <= 0 || l.FreshnessMaxAge > 24*time.Hour {
		return errors.New("container limits are outside safe bounds")
	}
	return nil
}

type Source struct {
	ID         string    `json:"id"`
	Type       string    `json:"type"`
	ObservedAt time.Time `json:"observedAt"`
	ReceivedAt time.Time `json:"receivedAt"`
	Freshness  string    `json:"freshness"`
	State      string    `json:"state"`
	Reason     string    `json:"reason,omitempty"`
}
type Port struct {
	ContainerPort int    `json:"containerPort"`
	HostPort      int    `json:"hostPort,omitempty"`
	Protocol      string `json:"protocol"`
}
type RawContainer struct {
	ID, Name, Image, ImageDigest, State, Health string
	IntentionalStop                             bool
	MetricsAvailable, LifecycleAvailable        bool
	UptimeSeconds                               float64
	RestartCount                                int
	ExitCode                                    int
	CPUPercent                                  float64
	MemoryBytes, MemoryLimitBytes               uint64
	NetworkRxBytes, NetworkTxBytes              uint64
	BlockReadBytes, BlockWriteBytes             uint64
	Ports                                       []Port
	Volumes, Networks                           []string
	Project                                     string
	Labels                                      map[string]string
}
type Container struct {
	ID                 string            `json:"id"`
	Name               string            `json:"name"`
	Image              string            `json:"image,omitempty"`
	ImageDigest        string            `json:"imageDigest,omitempty"`
	State              string            `json:"state"`
	Health             string            `json:"health"`
	IntentionalStop    bool              `json:"intentionalStop"`
	MetricsAvailable   bool              `json:"metricsAvailable"`
	LifecycleAvailable bool              `json:"lifecycleAvailable"`
	UptimeSeconds      float64           `json:"uptimeSeconds"`
	RestartCount       int               `json:"restartCount"`
	ExitCode           int               `json:"exitCode"`
	CPUPercent         float64           `json:"cpuPercent"`
	MemoryBytes        uint64            `json:"memoryBytes"`
	MemoryLimitBytes   uint64            `json:"memoryLimitBytes"`
	NetworkRxBytes     uint64            `json:"networkRxBytes"`
	NetworkTxBytes     uint64            `json:"networkTxBytes"`
	BlockReadBytes     uint64            `json:"blockReadBytes"`
	BlockWriteBytes    uint64            `json:"blockWriteBytes"`
	Ports              []Port            `json:"ports"`
	Volumes            []string          `json:"volumes"`
	Networks           []string          `json:"networks"`
	Project            string            `json:"project,omitempty"`
	Labels             map[string]string `json:"labels,omitempty"`
}
type RawSnapshot struct {
	Source                 Source
	Containers             []RawContainer
	ObservedAt, ReceivedAt time.Time
}
type Snapshot struct {
	ContractVersion string      `json:"contractVersion"`
	Source          Source      `json:"source"`
	Containers      []Container `json:"containers"`
	Total           int         `json:"total"`
	NextCursor      string      `json:"nextCursor,omitempty"`
}
type Provider interface {
	Snapshot(context.Context) (Snapshot, error)
}
type Adapter struct {
	Source interface {
		Snapshot(context.Context) (RawSnapshot, error)
	}
	Limits Limits
	Now    func() time.Time
}

func (a Adapter) Snapshot(ctx context.Context) (Snapshot, error) {
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if a.Source == nil {
		return UnknownSnapshot(time.Now().UTC(), "container", "agent", "source_unavailable"), nil
	}
	raw, err := a.Source.Snapshot(ctx)
	if err != nil {
		return Snapshot{}, err
	}
	now := time.Now().UTC()
	if a.Now != nil {
		now = a.Now()
	}
	return Normalize(raw, now, a.Limits)
}
func UnknownSnapshot(now time.Time, id, typ, reason string) Snapshot {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return Snapshot{ContractVersion: ContractVersion, Source: Source{ID: id, Type: typ, ReceivedAt: now, Freshness: "unavailable", State: "unknown", Reason: reason}, Containers: []Container{}, Total: 0}
}
func Normalize(raw RawSnapshot, now time.Time, limits Limits) (Snapshot, error) {
	limits = limits.withDefaults()
	if err := limits.Validate(); err != nil {
		return Snapshot{}, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if raw.ReceivedAt.IsZero() {
		raw.ReceivedAt = now
	}
	if raw.ObservedAt.IsZero() {
		raw.ObservedAt = raw.ReceivedAt
	}
	if raw.ObservedAt.After(now.Add(time.Minute)) {
		return Snapshot{}, errors.New("container observation is materially in the future")
	}
	if len(raw.Containers) > limits.MaxContainers {
		return Snapshot{}, errors.New("container count exceeds bounds")
	}
	source := raw.Source
	if source.ID == "" {
		source.ID = "container"
	}
	if source.Type == "" {
		source.Type = "agent"
	}
	source.ObservedAt = raw.ObservedAt.UTC()
	source.ReceivedAt = raw.ReceivedAt.UTC()
	source.Freshness = "fresh"
	source.State = "healthy"
	if now.Sub(raw.ObservedAt) > limits.FreshnessMaxAge {
		source.Freshness = "stale"
		source.State = "unknown"
		source.Reason = "stale_source"
	}
	items := make([]Container, 0, len(raw.Containers))
	for _, r := range raw.Containers {
		if strings.TrimSpace(r.ID) == "" || strings.TrimSpace(r.Name) == "" || len(r.Name) > 255 || r.RestartCount < 0 || r.UptimeSeconds < 0 || r.CPUPercent < 0 || r.CPUPercent > 10000 || math.IsNaN(r.CPUPercent) || math.IsInf(r.CPUPercent, 0) {
			return Snapshot{}, errors.New("invalid container identity or metrics")
		}
		if len(r.Ports) > limits.MaxPorts || len(r.Volumes) > limits.MaxVolumes || len(r.Networks) > limits.MaxNetworks || len(r.Labels) > limits.MaxLabels {
			return Snapshot{}, errors.New("container detail exceeds bounds")
		}
		ports := append([]Port(nil), r.Ports...)
		sort.Slice(ports, func(i, j int) bool {
			if ports[i].ContainerPort != ports[j].ContainerPort {
				return ports[i].ContainerPort < ports[j].ContainerPort
			}
			return ports[i].Protocol < ports[j].Protocol
		})
		volumes := sortedStrings(r.Volumes)
		networks := sortedStrings(r.Networks)
		labels := make(map[string]string, len(r.Labels))
		for k, v := range r.Labels {
			if len(k) <= 128 && len(v) <= 512 {
				labels[k] = v
			}
		}
		items = append(items, Container{ID: r.ID, Name: r.Name, Image: r.Image, ImageDigest: r.ImageDigest, State: normalizeRuntimeState(r.State), Health: normalizeHealth(r.Health), IntentionalStop: r.IntentionalStop, MetricsAvailable: r.MetricsAvailable, LifecycleAvailable: r.LifecycleAvailable, UptimeSeconds: r.UptimeSeconds, RestartCount: r.RestartCount, ExitCode: r.ExitCode, CPUPercent: r.CPUPercent, MemoryBytes: r.MemoryBytes, MemoryLimitBytes: r.MemoryLimitBytes, NetworkRxBytes: r.NetworkRxBytes, NetworkTxBytes: r.NetworkTxBytes, BlockReadBytes: r.BlockReadBytes, BlockWriteBytes: r.BlockWriteBytes, Ports: ports, Volumes: volumes, Networks: networks, Project: r.Project, Labels: labels})
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].Name != items[j].Name {
			return items[i].Name < items[j].Name
		}
		return items[i].ID < items[j].ID
	})
	return Snapshot{ContractVersion: ContractVersion, Source: source, Containers: items, Total: len(items)}, nil
}
func Page(snapshot Snapshot, limit int, after string, limits Limits) (Snapshot, error) {
	return FilteredPage(snapshot, limit, after, limits, "", "", "", "name")
}

func FilteredPage(snapshot Snapshot, limit int, after string, limits Limits, query, state, health, order string) (Snapshot, error) {
	limits = limits.withDefaults()
	if err := limits.Validate(); err != nil {
		return Snapshot{}, err
	}
	if limit < 1 || limit > limits.MaxPageSize {
		return Snapshot{}, errors.New("container page limit is outside bounds")
	}
	query, state, health, order = strings.ToLower(strings.TrimSpace(query)), strings.ToLower(strings.TrimSpace(state)), strings.ToLower(strings.TrimSpace(health)), strings.ToLower(strings.TrimSpace(order))
	if len(query) > 100 || (state != "" && normalizeRuntimeState(state) != state) || (health != "" && normalizeHealth(health) != health) || (order != "name" && order != "cpu" && order != "memory" && order != "state") {
		return Snapshot{}, errors.New("container filters are invalid")
	}
	items := make([]Container, 0, len(snapshot.Containers))
	for _, item := range snapshot.Containers {
		if query != "" && !strings.Contains(strings.ToLower(item.Name+" "+item.Project+" "+item.Image), query) {
			continue
		}
		if state != "" && item.State != state {
			continue
		}
		if health != "" && item.Health != health {
			continue
		}
		items = append(items, item)
	}
	sort.SliceStable(items, func(i, j int) bool {
		switch order {
		case "cpu":
			if items[i].CPUPercent != items[j].CPUPercent {
				return items[i].CPUPercent > items[j].CPUPercent
			}
		case "memory":
			if items[i].MemoryBytes != items[j].MemoryBytes {
				return items[i].MemoryBytes > items[j].MemoryBytes
			}
		case "state":
			if items[i].State != items[j].State {
				return items[i].State < items[j].State
			}
		}
		if items[i].Name != items[j].Name {
			return items[i].Name < items[j].Name
		}
		return items[i].ID < items[j].ID
	})
	start := 0
	if after != "" {
		n, err := strconv.Atoi(after)
		if err != nil || n < 0 || n > len(items) {
			return Snapshot{}, errors.New("invalid container cursor")
		}
		start = n
	}
	end := start + limit
	if end > len(items) {
		end = len(items)
	}
	result := snapshot
	result.Containers = items[start:end]
	result.Total = len(items)
	result.NextCursor = ""
	if end < len(items) {
		result.NextCursor = strconv.Itoa(end)
	}
	return result, nil
}
func sortedStrings(values []string) []string {
	r := append([]string(nil), values...)
	sort.Strings(r)
	return r
}
func normalizeRuntimeState(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	switch value {
	case "running", "restarting", "paused", "exited", "dead", "stopped", "created", "removing":
		return value
	default:
		return "unknown"
	}
}

func normalizeHealth(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	switch value {
	case "healthy", "unhealthy", "starting":
		return value
	default:
		return "unknown"
	}
}
