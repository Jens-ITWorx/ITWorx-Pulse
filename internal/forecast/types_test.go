package forecast

import (
	"context"
	"errors"
	"testing"
	"time"
)

func points(now time.Time) []Point {
	return []Point{{ObservedAt: now.Add(-14 * 24 * time.Hour), UsedBytes: 200}, {ObservedAt: now.Add(-7 * 24 * time.Hour), UsedBytes: 300}, {ObservedAt: now, UsedBytes: 400}}
}
func TestPredictDisplaysMethodWindowAndQualifiedDate(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	got, err := Predict("share", "Media", "share", 1000, points(now), now, Policy{Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if got.Method != MethodLinearMedian || got.Confidence != ConfidenceMedium || got.DaysToCapacity == nil || got.ProjectedAt == nil || got.RateBytesPerDay != 100.0/7.0 {
		t.Fatalf("forecast=%+v", got)
	}
}
func TestPredictRejectsFalsePrecisionForBulkImportAndIrregularHistory(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	bulk := []Point{{ObservedAt: now.Add(-14 * 24 * time.Hour), UsedBytes: 100}, {ObservedAt: now.Add(-7 * 24 * time.Hour), UsedBytes: 110}, {ObservedAt: now, UsedBytes: 1000}}
	got, err := Predict("share", "Media", "share", 2000, bulk, now, Policy{Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if got.Confidence != ConfidenceLow || got.DaysToCapacity != nil || got.Reason != "bulk_import_detected" {
		t.Fatalf("bulk=%+v", got)
	}
	irregular := []Point{{ObservedAt: now.Add(-20 * 24 * time.Hour), UsedBytes: 100}, {ObservedAt: now.Add(-19 * 24 * time.Hour), UsedBytes: 110}, {ObservedAt: now, UsedBytes: 300}}
	got, err = Predict("share", "Media", "share", 2000, irregular, now, Policy{Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if got.Reason != "irregular_intervals" || got.DaysToCapacity != nil {
		t.Fatalf("irregular=%+v", got)
	}
}
func TestPredictInsufficientDisabledAndBounded(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	got, err := Predict("share", "Media", "share", 1000, points(now)[:2], now, Policy{Enabled: true})
	if err != nil || got.Method != MethodInsufficient || got.DaysToCapacity != nil {
		t.Fatalf("insufficient=%+v err=%v", got, err)
	}
	got, err = Predict("share", "Media", "share", 1000, points(now), now, Policy{})
	if err != nil || got.Method != MethodDisabled || got.Enabled {
		t.Fatalf("disabled=%+v err=%v", got, err)
	}
	tooMany := make([]Point, 129)
	for i := range tooMany {
		tooMany[i] = Point{ObservedAt: now.Add(-time.Duration(i) * time.Hour), UsedBytes: uint64(i)}
	}
	if _, err = Predict("share", "Media", "share", 1000, tooMany, now, Policy{Enabled: true}); err == nil {
		t.Fatal("expected bound error")
	}
}
func TestAdapterCancellationAndUnknown(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := (Adapter{}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
	got, err := (Adapter{Now: func() time.Time { return time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC) }}).Snapshot(context.Background())
	if err != nil || len(got.Items) != 0 || got.QualifiedCount != 0 || got.Reason != "source_unavailable" {
		t.Fatalf("unknown=%+v err=%v", got, err)
	}
}

func BenchmarkPredictTargetScale(b *testing.B) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	history := make([]Point, 128)
	for index := range history {
		history[index] = Point{ObservedAt: now.Add(-time.Duration(127-index) * 6 * time.Hour), UsedBytes: uint64(index) * 1024 * 1024 * 1024}
	}
	policy := Policy{Enabled: true, Window: 30 * 24 * time.Hour, MinPoints: 3, MaxPoints: 128, MinSpan: 24 * time.Hour, BulkRateMultiplier: 6}
	b.ReportAllocs()
	for index := 0; index < b.N; index++ {
		if _, err := Predict("share", "Media", "share", 512*1024*1024*1024, history, now, policy); err != nil {
			b.Fatal(err)
		}
	}
}
