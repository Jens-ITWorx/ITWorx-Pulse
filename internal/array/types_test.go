package array

import (
	"context"
	"errors"
	"testing"
	"time"
)

type rawProvider struct {
	snapshot RawSnapshot
	err      error
}

func (p rawProvider) Snapshot(context.Context) (RawSnapshot, error) { return p.snapshot, p.err }

func baseRaw(now time.Time) RawSnapshot {
	return RawSnapshot{Source: Source{ID: "fixture-array", Type: "fixture"}, State: StateOperational, Parity: RawParity{Present: true, State: "idle"}, Members: []RawMember{{ID: "disk1", Name: "Disk 1", Role: "data", State: "online", CapacityBytes: 100}, {ID: "parity", Name: "Parity", Role: "parity", State: "online", CapacityBytes: 100}}, ObservedAt: now, ReceivedAt: now}
}

func TestNormalizeOperationalDegradedAndMissingFixtures(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	operational, err := Normalize(baseRaw(now), now, Limits{}, Policy{})
	if err != nil || operational.State != StateOperational || operational.Source.State != StateOperational {
		t.Fatalf("operational=%+v err=%v", operational, err)
	}
	degradedRaw := baseRaw(now)
	degradedRaw.Members[0].State = "emulated"
	degraded, err := Normalize(degradedRaw, now, Limits{}, Policy{})
	if err != nil || degraded.State != StateDegraded {
		t.Fatalf("degraded=%+v err=%v", degraded, err)
	}
	missingRaw := baseRaw(now)
	missingRaw.State = StateMissing
	missingRaw.Members[0].State = "missing"
	missing, err := Normalize(missingRaw, now, Limits{}, Policy{})
	if err != nil || missing.State != StateMissing {
		t.Fatalf("missing=%+v err=%v", missing, err)
	}
}

func TestNormalizeProgressSpeedHistoryAndDeterministicOrder(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	start := now.Add(-10 * time.Minute)
	older := now.Add(-2 * time.Hour)
	raw := baseRaw(now)
	raw.Members = append(raw.Members, RawMember{ID: "disk0", Name: "Disk 0", Role: "data", State: "online"})
	raw.CurrentCheck = &RawCheck{ID: "check-current", State: "running", ProgressPercent: 42.5, SpeedBytesPerSecond: 123456, StartedAt: &start}
	raw.History = []RawCheck{{ID: "old", State: "completed", ProgressPercent: 100, CompletedAt: &older}, {ID: "new", State: "failed", ProgressPercent: 87, Errors: 2, CompletedAt: &start}}
	got, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if got.CurrentCheck == nil || got.CurrentCheck.ProgressPercent != 42.5 || got.CurrentCheck.SpeedBytesPerSecond != 123456 {
		t.Fatalf("current check=%+v", got.CurrentCheck)
	}
	if len(got.History) != 2 || got.History[0].ID != "new" {
		t.Fatalf("history=%+v", got.History)
	}
	if got.Members[0].ID != "disk0" || got.Members[1].Role != "data" {
		t.Fatalf("members=%+v", got.Members)
	}
}

func TestNormalizeStaleIsUnknownAndContextCancellation(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := baseRaw(now.Add(-2 * time.Minute))
	got, err := Normalize(raw, now, Limits{}, Policy{FreshnessMaxAge: time.Minute})
	if err != nil || got.State != StateUnknown || got.Source.State != StateUnknown || got.Source.Freshness != Stale || got.Members[0].State != StateUnknown {
		t.Fatalf("stale=%+v err=%v", got, err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = (Adapter{}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}

func TestTransitionEventsAreBoundedAndDeterministic(t *testing.T) {
	at := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	previous := UnknownSnapshot(at, "fixture-array", "fixture", "initial")
	current := previous
	current.ObservedAt = at
	current.Source.State = StateDegraded
	current.State = StateDegraded
	current.Parity.State = "failed"
	current.Parity.Errors = 3
	events := TransitionEvents(previous, current)
	if len(events) != 2 {
		t.Fatalf("events=%+v", events)
	}
	if events[0].Type != "array.degraded" || events[1].Type != "array.parity_changed" {
		t.Fatalf("events=%+v", events)
	}
	if events[0].ID == "" || !events[1].OccurredAt.Equal(at) {
		t.Fatalf("events=%+v", events)
	}
}

func TestAdapterUnknownFallbackAndProviderError(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	unknown, err := (Adapter{Now: func() time.Time { return now }}).Snapshot(context.Background())
	if err != nil || unknown.State != StateUnknown || unknown.Source.Reason != "source_unavailable" {
		t.Fatalf("unknown=%+v err=%v", unknown, err)
	}
	expected := errors.New("fixture")
	_, err = (Adapter{Source: rawProvider{err: expected}}).Snapshot(context.Background())
	if !errors.Is(err, expected) {
		t.Fatalf("err=%v", err)
	}
}

func TestArrayMembersDeduplicateByCanonicalPhysicalIdentity(t *testing.T) {
	now := time.Date(2026, 8, 11, 23, 45, 0, 0, time.UTC)
	raw := baseRaw(now)
	raw.Members = []RawMember{{ID: " DISK-1 ", Name: "disk1", Role: "data", State: "online", CapacityBytes: 100}, {ID: " DISK-1 ", Name: "disk1", Role: "data", State: "online", CapacityBytes: 100}}
	got, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil || len(got.Members) != 1 || got.Members[0].ID != "disk-1" {
		t.Fatalf("members=%+v err=%v", got.Members, err)
	}
	raw.Members[1].Role = "parity"
	if _, err := Normalize(raw, now, Limits{}, Policy{}); err == nil {
		t.Fatal("conflicting physical roles must fail closed")
	}
}
