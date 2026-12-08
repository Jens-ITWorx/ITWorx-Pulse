package application

import (
	"testing"
	"time"
)

func appSource(now time.Time) Source {
	return Source{ID: "agent", Type: "agent", ObservedAt: now, ReceivedAt: now}
}

func TestCriticalAndOptionalAggregationAndReasons(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	snapshot, err := BuildSnapshot(appSource(now), []DiscoveredApplication{{ID: "app-1", Name: "Pulse", Components: []ComponentInput{
		{ID: "db", Name: "Database", Kind: "container", ContainerState: StateHealthy, ServiceState: StateHealthy, Critical: true},
		{ID: "worker", Name: "Worker", Kind: "container", ContainerState: StateDown, ServiceState: StateDown, Critical: false},
	}}}, nil, now)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Applications[0].Status != StateDegraded || len(snapshot.Applications[0].Reasons) != 1 || snapshot.Applications[0].Reasons[0].Critical {
		t.Fatalf("unexpected optional aggregation: %+v", snapshot.Applications[0])
	}
}
func TestServiceDownWhileContainerRunningDegradesCriticalApplication(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	snapshot, err := BuildSnapshot(appSource(now), []DiscoveredApplication{{ID: "app-1", Name: "Pulse", Components: []ComponentInput{
		{ID: "api", Name: "API", Kind: "container", ContainerState: StateHealthy, ServiceState: StateDown, Critical: true},
	}}}, nil, now)
	if err != nil {
		t.Fatal(err)
	}
	app := snapshot.Applications[0]
	if app.Status != StateDegraded || len(app.Reasons) != 1 || app.Reasons[0].Code != "service_down" || !app.Reasons[0].Critical {
		t.Fatalf("service failure not explained: %+v", app)
	}
}
func TestUnknownCriticalIsNotHealthy(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	snapshot, err := BuildSnapshot(appSource(now), []DiscoveredApplication{{ID: "app-1", Name: "Pulse", Components: []ComponentInput{{ID: "db", Name: "Database", Critical: true, ContainerState: StateUnknown}}}}, nil, now)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Applications[0].Status != StateUnknown {
		t.Fatalf("unknown critical became healthy: %+v", snapshot.Applications[0])
	}
}

func TestStateNormalizationIsCaseInsensitive(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	snapshot, err := BuildSnapshot(appSource(now), []DiscoveredApplication{{ID: "app-1", Name: "Pulse", Components: []ComponentInput{{ID: "api", Name: "API", Critical: true, ContainerState: "HEALTHY", ServiceState: "HEALTHY"}}}}, nil, now)
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Applications[0].Status != StateHealthy {
		t.Fatalf("uppercase healthy state was not normalized: %+v", snapshot.Applications[0])
	}
}
func TestUserOverridePersistsAcrossDiscoveryProjection(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	discovered := []DiscoveredApplication{{ID: "app-1", Name: "Discovered name", Components: []ComponentInput{{ID: "worker", Name: "Worker", Critical: true, ContainerState: StateHealthy}}}}
	override := []ApplicationOverride{{ApplicationID: "app-1", Name: "Handmatige naam", CriticalByComponent: map[string]bool{"worker": false}}}
	first, err := BuildSnapshot(appSource(now), discovered, override, now)
	if err != nil {
		t.Fatal(err)
	}
	second, err := BuildSnapshot(appSource(now.Add(time.Minute)), discovered, override, now.Add(time.Minute))
	if err != nil {
		t.Fatal(err)
	}
	for _, snapshot := range []Snapshot{first, second} {
		if snapshot.Applications[0].Name != "Handmatige naam" || !snapshot.Applications[0].Overridden || snapshot.Applications[0].Components[0].Critical {
			t.Fatalf("override not retained: %+v", snapshot.Applications[0])
		}
	}
}
func TestStableApplicationIDIsDeterministic(t *testing.T) {
	if StableApplicationID("agent", "pulse") != StableApplicationID("agent", "pulse") {
		t.Fatal("stable application id changed")
	}
}
