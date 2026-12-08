package disk

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestNormalizeFortyDiskFixtureCapacityAndPrivacy(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := RawSnapshot{Source: Source{ID: "fixture-disks", Type: "fixture"}, ObservedAt: now, ReceivedAt: now}
	for i := 0; i < 40; i++ {
		raw.Disks = append(raw.Disks, RawDisk{ID: "disk-" + string(rune('a'+i%26)) + string(rune('0'+i/26)), Name: "Disk " + string(rune('A'+i%26)), Role: "data", State: StateOnline, Model: "Model-X", Serial: "SERIAL-123456789", Filesystem: "xfs", SizeBytes: 1000, UsedBytes: uint64(i), Inodes: &RawInodes{Total: 100, Used: uint64(i)}})
	}
	got, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Total != 40 || len(got.Disks) != 40 {
		t.Fatalf("total=%d disks=%d", got.Total, len(got.Disks))
	}
	if got.Disks[0].UtilizationPercent != 0 {
		t.Fatalf("first disk capacity=%+v", got.Disks[0])
	}
	var usedTen *Disk
	for i := range got.Disks {
		if got.Disks[i].UsedBytes == 10 {
			usedTen = &got.Disks[i]
			break
		}
	}
	if usedTen == nil || usedTen.FreeBytes != 990 || usedTen.Inodes == nil || usedTen.Inodes.Free != 90 {
		t.Fatalf("capacity/inodes=%+v", usedTen)
	}
	if got.Disks[0].SerialDisplay == "SERIAL-123456789" || got.Disks[0].SerialDisplay != "••••6789" {
		t.Fatalf("serial=%q", got.Disks[0].SerialDisplay)
	}
}
func TestMissingDiskHistoryIsPreservedAndSorted(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	older := now.Add(-time.Hour)
	raw := RawSnapshot{ObservedAt: now, ReceivedAt: now, MissingHistory: []RawMissingObservation{{DiskID: "disk-old", Name: "Old", ObservedAt: older, Reason: "removed"}, {DiskID: "disk-new", Name: "New", ObservedAt: now, Reason: "missing"}}}
	got, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got.MissingHistory) != 2 || got.MissingHistory[0].DiskID != "disk-new" || got.MissingHistory[1].Reason != "removed" {
		t.Fatalf("history=%+v", got.MissingHistory)
	}
}
func TestInvalidCapacityAndStaleUnknown(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := RawSnapshot{ObservedAt: now, ReceivedAt: now, Disks: []RawDisk{{ID: "disk", Name: "Disk", SizeBytes: 1, UsedBytes: 2}}}
	if _, err := Normalize(raw, now, Limits{}, Policy{}); err == nil {
		t.Fatal("expected capacity error")
	}
	raw.Disks[0].UsedBytes = 1
	raw.ObservedAt = now.Add(-2 * time.Minute)
	got, err := Normalize(raw, now, Limits{}, Policy{FreshnessMaxAge: time.Minute})
	if err != nil || got.Source.State != StateUnknown || got.Source.Freshness != Stale || got.Disks[0].State != StateUnknown || got.Disks[0].CapacitySeverity != StateUnknown {
		t.Fatalf("snapshot=%+v err=%v", got, err)
	}
}
func TestAdapterContextAndUnknown(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := (Adapter{}).Snapshot(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
	got, err := (Adapter{Now: func() time.Time { return time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC) }}).Snapshot(context.Background())
	if err != nil || got.Source.Reason != "source_unavailable" || got.Source.State != StateUnknown {
		t.Fatalf("got=%+v err=%v", got, err)
	}
}

func TestNormalizeSeparatesCapacityThermalAndAvailability(t *testing.T) {
	now := time.Date(2026, 8, 11, 23, 45, 0, 0, time.UTC)
	raw := RawSnapshot{ObservedAt: now, ReceivedAt: now, Disks: []RawDisk{
		{ID: " DISK-10 ", Name: "disk10", Role: "data", State: StateOnline, SizeBytes: 10000, UsedBytes: 9999, Temperature: &RawTemperature{Available: true, Celsius: 44, ObservedAt: now}},
		{ID: "CACHE", Name: "cache", Role: "cache", State: StateOnline, SizeBytes: 100, UsedBytes: 50, Temperature: &RawTemperature{Available: true, Celsius: 61, ObservedAt: now}},
	}}
	got, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if got.Disks[0].ID != "cache" || got.Disks[0].State != StateOnline || got.Disks[0].CapacitySeverity != "normal" || got.Disks[0].ThermalSeverity != "critical" {
		t.Fatalf("cache signals were conflated: %+v", got.Disks[0])
	}
	if got.Disks[1].ID != "disk-10" || got.Disks[1].State != StateOnline || got.Disks[1].CapacitySeverity != "critical" || got.Disks[1].ThermalSeverity != "normal" {
		t.Fatalf("disk signals were conflated: %+v", got.Disks[1])
	}
}

func TestNormalizeDiskDuplicatesAreIdempotentAndConflictsFail(t *testing.T) {
	now := time.Date(2026, 8, 11, 23, 45, 0, 0, time.UTC)
	item := RawDisk{ID: "DISK-1", Name: "disk1", Role: "data", State: StateOnline, SizeBytes: 100, UsedBytes: 20}
	got, err := Normalize(RawSnapshot{ObservedAt: now, ReceivedAt: now, Disks: []RawDisk{item, item}}, now, Limits{}, Policy{})
	if err != nil || got.Total != 1 {
		t.Fatalf("duplicate snapshot was not idempotent: %+v err=%v", got, err)
	}
	conflict := item
	conflict.ID = "disk-1"
	conflict.UsedBytes = 30
	if _, err := Normalize(RawSnapshot{ObservedAt: now, ReceivedAt: now, Disks: []RawDisk{item, conflict}}, now, Limits{}, Policy{}); err == nil {
		t.Fatal("conflicting duplicate disk must fail closed")
	}
}
