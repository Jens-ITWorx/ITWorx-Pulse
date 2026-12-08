package share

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
	return RawSnapshot{Source: Source{ID: "fixture-shares", Type: "fixture"}, Shares: []RawShare{{ID: "share-media", Name: "Media", StoragePolicy: StoragePolicy{Allocation: "high-water", CachePolicy: "prefer", PrimaryPool: "array", CachePool: "cache"}, UsedBytes: 700, SizeObservedAt: now, SizeState: SizeCached, Placements: []RawPlacement{{PoolID: "cache", Bytes: 200}, {PoolID: "array", Bytes: 500}}, GrowthHistory: []RawGrowthPoint{{ObservedAt: now.Add(-24 * time.Hour), UsedBytes: 500}, {ObservedAt: now, UsedBytes: 700}}}}, ObservedAt: now, ReceivedAt: now}
}

func TestNormalizePreservesPolicyPlacementsAndAccurateGrowth(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	got, err := Normalize(baseRaw(now), now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	item := got.Shares[0]
	if item.StoragePolicy.CachePool != "cache" || item.Placements[0].PoolID != "array" || item.GrowthHistory[1].DeltaBytes != 200 || item.GrowthHistory[1].RateBytesPerDay != 200 {
		t.Fatalf("share=%+v", item)
	}
}
func TestPlanScanBoundsExpensiveRefreshes(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	shares := make([]Share, 0, 64)
	for i := 0; i < 64; i++ {
		shares = append(shares, Share{ID: fmt.Sprintf("share-%02d", i), Name: fmt.Sprintf("Share %02d", i), SizeState: SizeUnknown})
	}
	plan := PlanScan(now, shares, ScanPolicy{MaxSharesPerRun: 16, CacheTTL: time.Minute})
	if len(plan.DueShareIDs) != 16 || plan.DeferredCount != 48 || plan.CacheTTLSeconds != 60 {
		t.Fatalf("plan=%+v", plan)
	}
	if plan.DueShareIDs[0] != "share-00" || plan.DueShareIDs[15] != "share-15" {
		t.Fatalf("ids=%v", plan.DueShareIDs)
	}
}
func TestNormalizeStaleAndInvalidContentBoundaries(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := baseRaw(now.Add(-3 * time.Minute))
	got, err := Normalize(raw, now, Limits{}, Policy{FreshnessMaxAge: time.Minute})
	if err != nil || got.Source.State != StateUnknown || got.Shares[0].SizeState != SizeUnknown {
		t.Fatalf("stale=%+v err=%v", got, err)
	}
	raw = baseRaw(now)
	raw.Shares[0].GrowthHistory[1].ObservedAt = now.Add(2 * time.Hour)
	if _, err = Normalize(raw, now, Limits{}, Policy{}); err == nil {
		t.Fatal("expected future growth validation")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = (Adapter{Source: rawProvider{snapshot: raw}}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}
func TestAdapterUnknownFallback(t *testing.T) {
	got, err := (Adapter{Now: func() time.Time { return time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC) }}).Snapshot(context.Background())
	if err != nil || got.Source.Reason != "source_unavailable" || got.Source.State != StateUnknown {
		t.Fatalf("snapshot=%+v err=%v", got, err)
	}
}
