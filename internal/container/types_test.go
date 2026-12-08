package container

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"
)

func TestNormalizeAcceptsBoundedOperationalContainerHeadroom(t *testing.T) {
	now := time.Date(2026, 8, 21, 12, 0, 0, 0, time.UTC)
	raw := RawSnapshot{Source: Source{ID: "agent"}, ObservedAt: now, ReceivedAt: now}
	for index := 0; index < DefaultMaxContainers; index++ {
		raw.Containers = append(raw.Containers, RawContainer{ID: fmt.Sprintf("id-%03d", index), Name: fmt.Sprintf("container-%03d", index), State: "running"})
	}
	if snapshot, err := Normalize(raw, now, Limits{}); err != nil || snapshot.Total != DefaultMaxContainers {
		t.Fatalf("bounded headroom snapshot total=%d err=%v", snapshot.Total, err)
	}
	raw.Containers = append(raw.Containers, RawContainer{ID: "overflow", Name: "overflow", State: "running"})
	if _, err := Normalize(raw, now, Limits{}); err == nil {
		t.Fatal("container inventory beyond bounded headroom was accepted")
	}
}

func TestNormalize150ContainerFixtureAndSeparateStateHealth(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := RawSnapshot{Source: Source{ID: "agent-1"}, ObservedAt: now, ReceivedAt: now}
	for i := 0; i < 150; i++ {
		raw.Containers = append(raw.Containers, RawContainer{ID: string(rune('a'+i/26)) + string(rune('a'+i%26)), Name: "container-" + string(rune('a'+i%26)) + "-" + string(rune('0'+i/26)), State: "running", Health: "unhealthy", CPUPercent: 1})
	}
	raw.Containers[0].IntentionalStop = true
	raw.Containers[0].State = "exited"
	raw.Containers[0].Health = "healthy"
	snapshot, err := Normalize(raw, now, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Total != 150 || len(snapshot.Containers) != 150 || snapshot.Containers[0].State == snapshot.Containers[0].Health {
		t.Fatalf("container state and health were conflated: %+v", snapshot.Containers[0])
	}
	foundStopped := false
	for _, item := range snapshot.Containers {
		if item.IntentionalStop {
			foundStopped = item.State == "exited" && item.Health == "healthy"
		}
	}
	if !foundStopped {
		t.Fatal("intentional stop was not preserved")
	}
}

func TestPageIsBoundedAndDeterministic(t *testing.T) {
	now := time.Now().UTC()
	raw := RawSnapshot{Source: Source{ID: "agent"}, ObservedAt: now, ReceivedAt: now, Containers: []RawContainer{{ID: "b", Name: "zeta", State: "running"}, {ID: "a", Name: "alpha", State: "running"}}}
	snapshot, err := Normalize(raw, now, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	page, err := Page(snapshot, 1, "", Limits{})
	if err != nil || len(page.Containers) != 1 || page.Containers[0].Name != "alpha" || page.NextCursor != "1" {
		t.Fatalf("page=%+v err=%v", page, err)
	}
	if _, err := Page(snapshot, 101, "", Limits{}); err == nil {
		t.Fatal("oversized page accepted")
	}
}

func TestFilteredPageFiltersBeforeCursorAndSortsDeterministically(t *testing.T) {
	snapshot := Snapshot{Containers: []Container{{ID: "b", Name: "Beta", State: "running", Health: "healthy", CPUPercent: 5}, {ID: "a", Name: "Alpha", State: "running", Health: "healthy", CPUPercent: 10}, {ID: "c", Name: "Other", State: "exited", Health: "unknown"}}}
	page, err := FilteredPage(snapshot, 1, "", Limits{}, "a", "running", "healthy", "cpu")
	if err != nil || page.Total != 2 || len(page.Containers) != 1 || page.Containers[0].ID != "a" || page.NextCursor != "1" {
		t.Fatalf("filtered page=%+v err=%v", page, err)
	}
	next, err := FilteredPage(snapshot, 1, page.NextCursor, Limits{}, "a", "running", "healthy", "cpu")
	if err != nil || len(next.Containers) != 1 || next.Containers[0].ID != "b" {
		t.Fatalf("next filtered page=%+v err=%v", next, err)
	}
}

func TestStaleSourceAndContextCancellation(t *testing.T) {
	now := time.Now().UTC()
	raw := RawSnapshot{Source: Source{ID: "agent"}, ObservedAt: now.Add(-2 * time.Minute), ReceivedAt: now, Containers: []RawContainer{{ID: "a", Name: "alpha", State: "running"}}}
	snapshot, err := Normalize(raw, now, Limits{FreshnessMaxAge: time.Minute})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Source.State != "unknown" || snapshot.Source.Freshness != "stale" {
		t.Fatalf("source=%+v", snapshot.Source)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = (Adapter{}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}

func TestNormalizeCanonicalizesRuntimeAndPreservesAvailability(t *testing.T) {
	now := time.Date(2026, 8, 12, 0, 0, 0, 0, time.UTC)
	snapshot, err := Normalize(RawSnapshot{
		Source: Source{ID: "agent"}, ObservedAt: now, ReceivedAt: now,
		Containers: []RawContainer{
			{ID: "a", Name: "alpha", State: " RUNNING ", Health: " HEALTHY ", MetricsAvailable: true, LifecycleAvailable: true},
			{ID: "b", Name: "beta", State: "RUNNING", Health: "Up 34 hours"},
		},
	}, now, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Containers[0].State != "running" || snapshot.Containers[0].Health != "healthy" || !snapshot.Containers[0].MetricsAvailable || !snapshot.Containers[0].LifecycleAvailable {
		t.Fatalf("canonical container = %+v", snapshot.Containers[0])
	}
	if snapshot.Containers[1].State != "running" || snapshot.Containers[1].Health != "unknown" || snapshot.Containers[1].MetricsAvailable || snapshot.Containers[1].LifecycleAvailable {
		t.Fatalf("missing telemetry was fabricated: %+v", snapshot.Containers[1])
	}
}
