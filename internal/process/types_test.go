package process

import (
	"context"
	"errors"
	"testing"
	"time"
)

func processFixture(now time.Time) RawSnapshot {
	return RawSnapshot{Source: Source{ID: "agent-1", Type: "agent"}, Processes: []RawProcess{{PID: 2, Name: "/usr/bin/worker --secret-token=redacted", State: "running", RuntimeSeconds: 20, CPUPercent: 40, MemoryBytes: 200}, {PID: 1, Name: "init", State: "sleeping", RuntimeSeconds: 100, CPUPercent: 40, MemoryBytes: 500}}, ObservedAt: now, ReceivedAt: now}
}

func TestNormalizeMinimizesSensitiveProcessNameAndPreservesMetrics(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	snapshot, err := Normalize(processFixture(now), now, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if snapshot.Processes[0].Name != "worker" || snapshot.Processes[0].MemoryBytes != 200 || snapshot.Processes[0].CPUPercent != 40 {
		t.Fatalf("unexpected process normalization: %+v", snapshot.Processes[0])
	}
	if snapshot.Processes[0].Name == "init" {
		t.Fatal("unexpected fixture ordering assumption")
	}
}

func TestPageIsBoundedAndDeterministic(t *testing.T) {
	now := time.Now().UTC()
	snapshot, err := Normalize(processFixture(now), now, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	page, err := Page(snapshot, SortCPU, 1, "", Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if len(page.Processes) != 1 || page.Processes[0].PID != 1 || page.NextCursor != "1" || page.Total != 2 {
		t.Fatalf("page=%+v", page)
	}
	next, err := Page(snapshot, SortCPU, 1, page.NextCursor, Limits{})
	if err != nil {
		t.Fatal(err)
	}
	if len(next.Processes) != 1 || next.Processes[0].PID != 2 || next.NextCursor != "" {
		t.Fatalf("next=%+v", next)
	}
	if _, err := Page(snapshot, SortCPU, 101, "", Limits{MaxPageSize: 100}); err == nil {
		t.Fatal("unbounded page accepted")
	}
}

func TestFilteredPageFiltersBeforePagination(t *testing.T) {
	snapshot := Snapshot{Processes: []Process{{PID: 1, Name: "postgres", ContainerName: "db", CPUPercent: 2}, {PID: 2, Name: "worker", ContainerName: "pulse", CPUPercent: 5}, {PID: 3, Name: "api", ContainerName: "pulse", CPUPercent: 4}}}
	page, err := FilteredPage(snapshot, SortCPU, 1, "", Limits{}, "", "pulse")
	if err != nil || page.Total != 2 || page.Processes[0].PID != 2 || page.NextCursor != "1" {
		t.Fatalf("filtered page=%+v err=%v", page, err)
	}
}

func TestNormalizeRejectsUnboundedRowsAndDoesNotExposeControlFields(t *testing.T) {
	now := time.Now().UTC()
	raw := processFixture(now)
	raw.Processes = make([]RawProcess, 1001)
	if _, err := Normalize(raw, now, Limits{}); err == nil {
		t.Fatal("unbounded rows accepted")
	}
	if _, ok := interface{}(Process{}).(interface{ Kill() }); ok {
		t.Fatal("process model exposes kill capability")
	}
}

type source struct{ value RawSnapshot }

func (s source) Snapshot(ctx context.Context) (RawSnapshot, error) {
	if err := ctx.Err(); err != nil {
		return RawSnapshot{}, err
	}
	return s.value, nil
}

func TestAdapterHonorsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := (Adapter{Source: source{value: processFixture(time.Now().UTC())}}).Snapshot(ctx)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err=%v", err)
	}
}
