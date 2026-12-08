package reverseproxy

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"
)

type routeClient struct {
	routes []RawRoute
	err    error
}

func (c routeClient) ListRoutes(context.Context) ([]RawRoute, error) { return c.routes, c.err }

func TestBuildSnapshotNormalizesRoutesAndPreservesSourceOwnership(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	snapshot, err := BuildSnapshot(now, Source{ID: "npm-prod", Type: "nginx_proxy_manager", ObservedAt: now, ReceivedAt: now}, []RawRoute{{ID: "host-2", Hostname: "B.Example.test.", Scheme: "HTTPS", Port: 443, TargetServiceID: "svc-b", TargetHost: "10.0.0.20", Enabled: true, SourceID: "npm-prod", ObservedAt: now}}, nil, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Routes) != 1 || snapshot.Routes[0].Hostname != "b.example.test" || snapshot.Routes[0].URL != "https://b.example.test" || snapshot.Routes[0].SourceID != "npm-prod" {
		t.Fatalf("unexpected route projection: %+v", snapshot.Routes)
	}
	if snapshot.Source.Capabilities[0].State != "unavailable" {
		t.Fatalf("expected source capability to remain unavailable without a connector state, got %+v", snapshot.Source.Capabilities)
	}
}

func TestBuildSnapshotRequiresConfirmedOverrideForHostConflict(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	routes := []RawRoute{{ID: "a", Hostname: "pulse.example.test", Scheme: "https", TargetServiceID: "svc-a", Enabled: true}, {ID: "b", Hostname: "pulse.example.test", Scheme: "https", TargetServiceID: "svc-b", Enabled: true}}
	if _, err := BuildSnapshot(now, Source{ID: "npm", Type: "npm"}, routes, nil, Limits{}); err == nil {
		t.Fatal("expected unconfirmed route conflict")
	}
	snapshot, err := BuildSnapshot(now, Source{ID: "npm", Type: "npm"}, routes, []Override{{Hostname: "pulse.example.test", TargetServiceID: "svc-confirmed", UserID: "operator-1", Confirmed: true}}, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Routes) != 1 || snapshot.Routes[0].TargetServiceID != "svc-confirmed" || !snapshot.Routes[0].Overridden || snapshot.Routes[0].OverrideSource != "user:operator-1" {
		t.Fatalf("unexpected confirmed override: %+v", snapshot.Routes)
	}
}

func TestConnectorDisabledAndUnavailableAreNonFatalAndNeverExposeCredentialReference(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	disabled := Connector{SourceID: "npm", CredentialRef: "secret/npm-token", Now: func() time.Time { return now }}
	snapshot, err := disabled.Snapshot(context.Background())
	if err != nil || snapshot.Source.State != StateDisabled || snapshot.Total != 0 {
		t.Fatalf("unexpected disabled snapshot: %+v, %v", snapshot, err)
	}
	payload, err := json.Marshal(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(payload), "secret/npm-token") {
		t.Fatalf("credential reference leaked into snapshot: %s", payload)
	}
	unavailable := Connector{Enabled: true, SourceID: "npm", Client: routeClient{err: errors.New("connection refused")}, Now: func() time.Time { return now }}
	snapshot, err = unavailable.Snapshot(context.Background())
	if err != nil || snapshot.Source.State != StateUnknown || snapshot.Source.Reason != "connector_unavailable" {
		t.Fatalf("unexpected unavailable snapshot: %+v, %v", snapshot, err)
	}
}

func TestConnectorPropagatesCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := (Connector{}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestBuildSnapshotTargetScaleIsBounded(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	raw := make([]RawRoute, 150)
	for index := range raw {
		raw[index] = RawRoute{ID: fmt.Sprintf("route-%03d", index), Hostname: fmt.Sprintf("service-%03d.example.test", index), Scheme: "https", TargetServiceID: fmt.Sprintf("svc-%03d", index), Enabled: true, ObservedAt: now}
	}
	snapshot, err := BuildSnapshot(now, Source{ID: "npm", Type: "npm", State: StateEnabled}, raw, nil, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Total != 150 || len(snapshot.Routes) != 150 {
		t.Fatalf("target-scale routes were not preserved within bounds: total=%d len=%d", snapshot.Total, len(snapshot.Routes))
	}
	if _, err := BuildSnapshot(now, Source{ID: "npm", Type: "npm", State: StateEnabled}, append(raw, RawRoute{ID: "route-over", Hostname: "over.example.test", Scheme: "https", Enabled: true}), nil, Limits{}); err == nil {
		t.Fatal("expected route bound rejection above target")
	}
}
