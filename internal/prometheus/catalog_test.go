package prometheus

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/itworx/pulse/internal/metriccatalog"
)

func TestCatalogReportsScopedAndAggregateMetrics(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/query" || r.URL.Query().Get("query") != catalogProbeQuery() {
			t.Errorf("unexpected catalog probe")
		}
		fmt.Fprint(w, `{"status":"success","data":{"resultType":"vector","result":[{"metric":{"pulse_capability":"node-exporter.cpu","instance":"tower:9100"}},{"metric":{"pulse_capability":"smart.temperature"}}]}}`)
	}))
	defer server.Close()
	client, err := New(server.URL, nil, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	registry, err := metriccatalog.DefaultRegistry()
	if err != nil {
		t.Fatal(err)
	}
	result := registry.ObservedResponse(client.CatalogObservations(context.Background()))
	observed := map[string]metriccatalog.Binding{}
	for _, binding := range result.Bindings {
		observed[binding.SemanticName] = binding
	}
	cpu := observed["host.cpu.utilization"]
	if cpu.State != metriccatalog.BindingSupported || cpu.Scope == nil || cpu.Scope.Key != "serverId" || len(cpu.Scope.Values) != 1 || cpu.Scope.Values[0] != "tower:9100" {
		t.Fatalf("CPU scope: %+v", cpu)
	}
	if observed["storage.disk.temperature.maximum"].State != metriccatalog.BindingSupported || observed["storage.disk.temperature"].State != metriccatalog.BindingUnavailable || observed["host.memory.utilization"].State != metriccatalog.BindingUnsupported {
		t.Fatalf("unexpected bindings: %+v", result.Bindings)
	}
	client.CatalogObservations(context.Background())
	if client.Metrics().Requests != 1 {
		t.Fatal("expected one cached capability probe")
	}
}

func TestCatalogProbeFailureIsUnavailable(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusServiceUnavailable) }))
	defer server.Close()
	client, err := New(server.URL, nil, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	registry, err := metriccatalog.DefaultRegistry()
	if err != nil {
		t.Fatal(err)
	}
	for _, binding := range registry.ObservedResponse(client.CatalogObservations(context.Background())).Bindings {
		if binding.State != metriccatalog.BindingUnavailable {
			t.Fatalf("unexpected failure state: %+v", binding)
		}
	}
}
