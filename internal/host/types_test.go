package host

import (
	"context"
	"errors"
	"testing"
	"time"
)

func floatPtr(value float64) *float64 { return &value }

func fixtureRaw(now time.Time) RawSnapshot {
	used := uint64(6 * 1024 * 1024 * 1024)
	return RawSnapshot{
		Source:        Source{ID: "agent-1", Type: "agent", CapabilityVersion: ContractVersion},
		Identity:      HostIdentity{Name: "pulse-host", Version: "7.2.2", Arch: "amd64"},
		UptimeSeconds: 3600,
		CPU:           RawCPU{TotalPercent: floatPtr(42.5), PerCore: []float64{40, 45, 42.5}, IOWaitPercent: floatPtr(2)},
		Load:          RawLoad{One: 1.2, Five: 0.8, Fifteen: 0.4},
		Memory:        RawMemory{TotalBytes: 8 * 1024 * 1024 * 1024, AvailableBytes: 2 * 1024 * 1024 * 1024, UsedBytes: &used},
		Filesystems:   []RawFilesystem{{Mount: "/", Filesystem: "xfs", CapacityBytes: 100, UsedBytes: 25, Inodes: &RawInodes{Total: 1000, Used: 100}}},
		Network:       []RawNetworkInterface{{Name: "eth0", State: "up", RxBytes: 10, TxBytes: 20}},
		Time:          RawTime{Synchronized: true, OffsetSeconds: 0.002, Stratum: 2},
		ObservedAt:    now.Add(-2 * time.Second), ReceivedAt: now,
	}
}

func TestNormalizePreservesUnitsAndSortsCollections(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := fixtureRaw(now)
	raw.Filesystems = append(raw.Filesystems, RawFilesystem{Mount: "/data", CapacityBytes: 1000, UsedBytes: 500})
	raw.Network = append(raw.Network, RawNetworkInterface{Name: "bond0", State: "up"})
	snapshot, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.CPU.TotalPercent == nil || *snapshot.CPU.TotalPercent != 42.5 || snapshot.Memory.UsedBytes != 6*1024*1024*1024 || snapshot.Memory.UtilizationPercent != 75 {
		t.Fatalf("normalized units changed: %+v", snapshot)
	}
	if len(snapshot.CPU.PerCore) != 3 || len(snapshot.Filesystems) != 2 || snapshot.Filesystems[0].Mount != "/" || snapshot.Network[0].Name != "bond0" {
		t.Fatalf("bounded deterministic ordering failed: %+v", snapshot)
	}
	if snapshot.Status.State != StatusHealthy || snapshot.Source.Freshness != Fresh || snapshot.Time.State != StatusHealthy {
		t.Fatalf("unexpected healthy state: %+v source=%+v time=%+v", snapshot.Status, snapshot.Source, snapshot.Time)
	}
}

func TestNormalizeStaleSourceIsUnknown(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := fixtureRaw(now)
	raw.ObservedAt = now.Add(-time.Minute)
	snapshot, err := Normalize(raw, now, Limits{}, Policy{FreshnessMaxAge: 30 * time.Second})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Source.State != StatusUnknown || snapshot.Source.Freshness != Stale || snapshot.Status.State != StatusUnknown {
		t.Fatalf("stale source was not made unknown: %+v", snapshot)
	}
}

func TestHighLoadFixtureExplainsSustainedSaturation(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	raw := fixtureRaw(now)
	raw.CPU.PerCore = []float64{80, 80, 80, 80}
	raw.Load = RawLoad{One: 10, Five: 9, Fifteen: 8}
	snapshot, err := Normalize(raw, now, Limits{}, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Status.State != StatusDegraded || len(snapshot.Status.Reasons) == 0 || snapshot.Status.Reasons[0].Code != "load_sustained_saturation" {
		t.Fatalf("high-load policy was not explained: %+v", snapshot.Status)
	}
}

func TestNormalizeRejectsOutOfRangeAndUnboundedPayloads(t *testing.T) {
	now := time.Now().UTC()
	raw := fixtureRaw(now)
	raw.CPU.TotalPercent = floatPtr(101)
	if _, err := Normalize(raw, now, Limits{}, Policy{}); err == nil {
		t.Fatal("expected percentage validation error")
	}
	raw = fixtureRaw(now)
	raw.CPU.PerCore = make([]float64, 257)
	if _, err := Normalize(raw, now, Limits{}, Policy{}); err == nil {
		t.Fatal("expected collection bound error")
	}
}

type testRawSource struct {
	raw RawSnapshot
	err error
}

func (s testRawSource) Snapshot(ctx context.Context) (RawSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return RawSnapshot{}, err
	}
	return s.raw, s.err
}

func TestAdapterHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	adapter := Adapter{Source: testRawSource{raw: fixtureRaw(time.Now().UTC())}}
	if _, err := adapter.Snapshot(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}
