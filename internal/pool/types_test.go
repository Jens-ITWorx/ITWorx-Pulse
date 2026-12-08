package pool

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"
)

type rawProvider struct {
	snapshot RawSnapshot
	err      error
}

func (p rawProvider) Snapshot(context.Context) (RawSnapshot, error) { return p.snapshot, p.err }

func baseRaw(now time.Time) RawSnapshot {
	return RawSnapshot{Source: Source{ID: "fixture-pool", Type: "fixture"}, Pools: []RawPool{{ID: "cache", Name: "Cache", Filesystem: "btrfs", State: StateHealthy, UsableBytes: 1000, UsedBytes: 700, Profile: "raid1", Redundancy: "2 copies", Capabilities: Capabilities{Members: CapabilityAvailable, Capacity: CapabilityAvailable, Redundancy: CapabilityAvailable, Scrub: CapabilityAvailable, FilesystemErrors: CapabilityAvailable}, Members: []RawMember{{ID: "disk-b", Name: "Disk B", Role: "data", State: "online"}, {ID: "disk-a", Name: "Disk A", Role: "data", State: "online"}}, Scrub: &RawScrub{ID: "scrub-current", State: "running", ProgressPercent: 42}}}, ObservedAt: now, ReceivedAt: now}
}

func TestNormalizePoolSortsMembersAndPreservesFilesystemCapabilities(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	got, err := Normalize(baseRaw(now), now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Total != 1 || got.Pools[0].Filesystem != "btrfs" || got.Pools[0].Members[0].ID != "disk-a" || got.Pools[0].FreeBytes != 300 || got.Pools[0].UtilizationPercent != 70 {
		t.Fatalf("snapshot=%+v", got)
	}
	if got.Pools[0].Capabilities.Scrub != CapabilityAvailable || got.Pools[0].Capabilities.SSDWear != CapabilityUnavailable {
		t.Fatalf("capabilities=%+v", got.Pools[0].Capabilities)
	}
}

func TestNormalizeDegradedMemberAndErrors(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := baseRaw(now)
	raw.Pools[0].Members[0].State = "missing"
	raw.Pools[0].Errors = []RawError{{ID: "checksum", Kind: "filesystem", Message: "checksum errors", Count: 2}}
	got, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Pools[0].State != StateDegraded || len(got.Pools[0].Errors) != 1 {
		t.Fatalf("pool=%+v", got.Pools[0])
	}
}

func TestNormalizeStaleMakesPoolUnknownAndRejectsInvalidPayload(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := baseRaw(now.Add(-2 * time.Minute))
	got, err := Normalize(raw, now, Limits{}, Policy{FreshnessMaxAge: time.Minute})
	if err != nil || got.Source.Freshness != Stale || got.Source.State != StateUnknown || got.Pools[0].State != StateUnknown {
		t.Fatalf("stale=%+v err=%v", got, err)
	}
	raw = baseRaw(now)
	raw.Pools[0].UsedBytes = 1001
	if _, err = Normalize(raw, now, Limits{}, Policy{}); err == nil {
		t.Fatal("expected capacity validation")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = (Adapter{Source: rawProvider{snapshot: raw}}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}

func TestScrubHistoryAndTransitionEventsAreDeterministic(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	old := baseRaw(now)
	old.Pools[0].Scrub = nil
	current := baseRaw(now)
	current.Pools[0].State = StateFaulted
	current.Pools[0].Scrub.State = "failed"
	current.Pools[0].Scrub.Errors = 3
	previous, _ := Normalize(old, now, Limits{}, Policy{})
	next, _ := Normalize(current, now, Limits{}, Policy{})
	events := TransitionEvents(previous, next)
	if len(events) != 2 || events[0].Type != "pool.faulted" || events[1].Type != "pool.scrub_failed" {
		t.Fatalf("events=%+v", events)
	}
	if events[0].ID == "" || events[1].EntityID != "cache" {
		t.Fatalf("events=%+v", events)
	}
}

func TestNormalizeTargetScale(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := RawSnapshot{ObservedAt: now, ReceivedAt: now, Pools: make([]RawPool, 0, 64)}
	for poolIndex := 0; poolIndex < 64; poolIndex++ {
		item := RawPool{ID: fmt.Sprintf("pool-%03d", poolIndex), Name: fmt.Sprintf("Pool %03d", poolIndex), Filesystem: "zfs", State: StateHealthy, UsableBytes: 1_000_000, UsedBytes: 400_000, Capabilities: Capabilities{Members: CapabilityAvailable, Capacity: CapabilityAvailable, Redundancy: CapabilityAvailable, Scrub: CapabilityUnsupported}}
		for memberIndex := 0; memberIndex < 16; memberIndex++ {
			item.Members = append(item.Members, RawMember{ID: fmt.Sprintf("disk-%03d-%02d", poolIndex, memberIndex), Name: fmt.Sprintf("Disk %02d", memberIndex), State: "online"})
		}
		raw.Pools = append(raw.Pools, item)
	}
	got, err := Normalize(raw, now, Limits{MaxPools: 64, MaxMembers: 1024}, Policy{})
	if err != nil || got.Total != 64 || len(got.Pools[0].Members) != 16 || got.Pools[0].Capabilities.Scrub != CapabilityUnsupported {
		t.Fatalf("target-scale total=%d first=%+v err=%v", got.Total, got.Pools[0], err)
	}
}

func TestCapacitySeverityDoesNotRewritePoolHealth(t *testing.T) {
	now := time.Date(2026, 8, 11, 23, 45, 0, 0, time.UTC)
	item := RawPool{ID: " CACHE ", Name: "cache", Filesystem: "zfs", State: StateHealthy, UsableBytes: 1000, UsedBytes: 999, Capabilities: Capabilities{Capacity: CapabilityAvailable}}
	got, err := Normalize(RawSnapshot{ObservedAt: now, ReceivedAt: now, Pools: []RawPool{item, item}}, now, Limits{}, Policy{})
	if err != nil || got.Total != 1 {
		t.Fatalf("pool duplicate was not idempotent: %+v err=%v", got, err)
	}
	if got.Pools[0].ID != "cache" || got.Pools[0].State != StateHealthy || got.Pools[0].CapacitySeverity != "critical" {
		t.Fatalf("pool capacity rewrote health: %+v", got.Pools[0])
	}
	conflict := item
	conflict.ID = "cache"
	conflict.UsedBytes = 998
	if _, err := Normalize(RawSnapshot{ObservedAt: now, ReceivedAt: now, Pools: []RawPool{item, conflict}}, now, Limits{}, Policy{}); err == nil {
		t.Fatal("conflicting duplicate pool must fail closed")
	}
}

func TestPoolMembersDeduplicateAndRejectConflictingRelations(t *testing.T) {
	now := time.Date(2026, 8, 11, 23, 45, 0, 0, time.UTC)
	member := RawMember{ID: " DEVICE-1 ", Name: "device1", Role: "data", State: "online", CapacityBytes: 100}
	item := RawPool{ID: "pool", Name: "pool", Filesystem: "zfs", State: StateHealthy, UsableBytes: 100, Members: []RawMember{member, member}}
	got, err := Normalize(RawSnapshot{ObservedAt: now, ReceivedAt: now, Pools: []RawPool{item}}, now, Limits{}, Policy{})
	if err != nil || len(got.Pools[0].Members) != 1 || got.Pools[0].Members[0].ID != "device-1" {
		t.Fatalf("members=%+v err=%v", got.Pools[0].Members, err)
	}
	item.Members[1].Role = "parity"
	if _, err := Normalize(RawSnapshot{ObservedAt: now, ReceivedAt: now, Pools: []RawPool{item}}, now, Limits{}, Policy{}); err == nil {
		t.Fatal("conflicting pool-member relation must fail closed")
	}
}
