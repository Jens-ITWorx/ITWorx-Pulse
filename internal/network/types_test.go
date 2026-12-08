package network

import (
	"fmt"
	"testing"
	"time"

	"github.com/itworx/pulse/internal/host"
	"github.com/itworx/pulse/internal/probe"
	"github.com/itworx/pulse/internal/service"
)

func TestBuildSnapshotSeparatesInternalInternetAndDNSHealth(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	hostSnapshot := host.Snapshot{Source: host.Source{ID: "agent-1", Freshness: host.Fresh, State: host.StatusHealthy, ObservedAt: now}, Status: host.Status{State: host.StatusHealthy}, ObservedAt: now, Network: []host.NetworkInterface{{Name: "eth0", State: "up", RxBytes: 100, TxBytes: 200, RxErrors: 2, TxErrors: 1, RxDrops: 3}}}
	serviceSnapshot := service.Snapshot{ObservedAt: now, Services: []service.ServiceStatus{{ID: "dns-service", State: service.StateUp, Probes: []service.ProbeConfig{{ID: "dns-probe", Type: probe.TypeDNS}}, History: []probe.Result{{ProbeID: "dns-probe", State: service.StateDown, ObservedAt: now}}}}}
	latency := 42
	snapshot, err := BuildSnapshot(now, hostSnapshot, serviceSnapshot, []Signal{{Scope: ScopeInternet, State: StateDown, Reason: "internet_target_failed", SourceID: "probe-internet", Freshness: "fresh", ObservedAt: now, LatencyMS: &latency}}, nil, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	states := make(map[string]Health, len(snapshot.Health))
	for _, item := range snapshot.Health {
		states[item.Scope] = item
	}
	if states[ScopeInternal].State != StateUp || states[ScopeDNS].State != StateDown || states[ScopeInternet].State != StateDown || states[ScopeGateway].State != StateUnknown {
		t.Fatalf("health scopes conflated: %+v", states)
	}
	if len(snapshot.Interfaces) != 1 || snapshot.Interfaces[0].RxErrors != 2 || snapshot.Interfaces[0].RxDrops != 3 {
		t.Fatalf("interface counters were not preserved: %+v", snapshot.Interfaces)
	}
}

func TestBuildSnapshotMapsStaleHostToUnknownAndPreservesCertificate(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	expires := now.Add(30 * 24 * time.Hour)
	hostSnapshot := host.Snapshot{Source: host.Source{ID: "agent-1", Freshness: host.Stale, State: host.StatusHealthy, Reason: "telemetry_stale", ObservedAt: now.Add(-time.Hour)}, Status: host.Status{State: host.StatusHealthy}, ObservedAt: now.Add(-time.Hour), Network: []host.NetworkInterface{{Name: "eth0", State: "up"}}}
	valid := true
	serviceSnapshot := service.Snapshot{ObservedAt: now, Services: []service.ServiceStatus{{ID: "tls-service", State: service.StateUp, Certificate: &probe.Certificate{ID: "cert-1", ServiceID: "tls-service", ObservedAt: now, ExpiresAt: &expires, HostnameValid: &valid, VerificationState: "valid"}}}}
	snapshot, err := BuildSnapshot(now, hostSnapshot, serviceSnapshot, nil, nil, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Health[0].State != StateUnknown || snapshot.Interfaces[0].State != StateUnknown || snapshot.Health[0].Reason != "telemetry_stale" {
		t.Fatalf("stale host was not unknown: %+v", snapshot)
	}
	if len(snapshot.Certificates) != 1 || snapshot.Certificates[0].ID != "cert-1" {
		t.Fatalf("certificate inventory missing: %+v", snapshot.Certificates)
	}
}

func TestBuildSnapshotRejectsInvalidSignalsAndBounds(t *testing.T) {
	if _, err := BuildSnapshot(time.Now(), host.Snapshot{}, service.Snapshot{}, []Signal{{Scope: "unknown", State: StateUp}}, nil, Limits{}); err == nil {
		t.Fatal("expected invalid scope")
	}
	if _, err := BuildSnapshot(time.Now(), host.Snapshot{}, service.Snapshot{}, nil, nil, Limits{MaxInterfaces: 0, MaxCertificates: 0, MaxEvents: 501}); err == nil {
		t.Fatal("expected invalid limit")
	}
}

func TestBuildSnapshotDistinguishesDNSConfigurationStalenessAndAvailability(t *testing.T) {
	now := time.Date(2026, 8, 12, 1, 0, 0, 0, time.UTC)
	hostSnapshot := host.Snapshot{Source: host.Source{Freshness: host.Fresh, State: host.StatusHealthy}, Status: host.Status{State: host.StatusHealthy}, ObservedAt: now}
	cases := []struct {
		name, reason, capability, configuration string
		snapshot                                service.Snapshot
	}{
		{name: "not configured", snapshot: service.Snapshot{CapabilityState: service.CapabilityAvailable, ConfigurationState: service.ConfigurationNotConfigured}, reason: "not_configured", capability: service.CapabilityAvailable, configuration: service.ConfigurationNotConfigured},
		{name: "stale", snapshot: service.Snapshot{CapabilityState: service.CapabilityAvailable, ConfigurationState: service.ConfigurationConfigured, Services: []service.ServiceStatus{{ID: "dns", State: service.StateUnknown, Reason: "stale_probe", Probes: []service.ProbeConfig{{ID: "dns-probe", Type: probe.TypeDNS, Enabled: true}}}}}, reason: "stale_probe", capability: service.CapabilityAvailable, configuration: service.ConfigurationConfigured},
		{name: "unavailable", snapshot: service.UnknownSnapshot(now, "source_unavailable"), reason: "source_unavailable", capability: service.CapabilityUnavailable, configuration: service.ConfigurationUnknown},
	}
	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			snapshot, err := BuildSnapshot(now, hostSnapshot, testCase.snapshot, nil, nil, Limits{})
			if err != nil {
				t.Fatal(err)
			}
			dns := snapshot.Health[2]
			if dns.Reason != testCase.reason || dns.CapabilityState != testCase.capability || dns.ConfigurationState != testCase.configuration {
				t.Fatalf("DNS state was conflated: %+v", dns)
			}
		})
	}
}

func TestBuildSnapshotTargetScaleIsBounded(t *testing.T) {
	now := time.Date(2026, 8, 2, 12, 0, 0, 0, time.UTC)
	hostSnapshot := host.Snapshot{Source: host.Source{Freshness: host.Fresh, State: host.StatusHealthy}, Status: host.Status{State: host.StatusHealthy}, ObservedAt: now}
	for index := 0; index < 300; index++ {
		hostSnapshot.Network = append(hostSnapshot.Network, host.NetworkInterface{Name: fmt.Sprintf("eth-%03d", index), State: "up"})
	}
	serviceSnapshot := service.Snapshot{ObservedAt: now}
	valid := true
	for index := 0; index < 150; index++ {
		serviceSnapshot.Services = append(serviceSnapshot.Services, service.ServiceStatus{ID: fmt.Sprintf("service-%03d", index), State: service.StateUp, History: []probe.Result{{ProbeID: fmt.Sprintf("probe-%03d", index), ObservedAt: now, Certificate: &probe.Certificate{ID: fmt.Sprintf("cert-%03d", index), ServiceID: fmt.Sprintf("service-%03d", index), ObservedAt: now, HostnameValid: &valid, VerificationState: "valid"}}}})
	}
	snapshot, err := BuildSnapshot(now, hostSnapshot, serviceSnapshot, nil, nil, Limits{MaxInterfaces: 128, MaxCertificates: 100, MaxEvents: 100})
	if err != nil {
		t.Fatal(err)
	}
	if len(snapshot.Interfaces) != 128 || len(snapshot.Certificates) != 100 {
		t.Fatalf("network target bounds failed: interfaces=%d certificates=%d", len(snapshot.Interfaces), len(snapshot.Certificates))
	}
}
