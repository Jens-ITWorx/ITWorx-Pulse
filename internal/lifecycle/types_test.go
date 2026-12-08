package lifecycle

import (
	"testing"
	"time"

	"github.com/itworx/pulse/internal/container"
)

func TestRestartLoopFiresWhileRunningAndEventsDeduplicate(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	before := container.Container{ID: "runtime", State: "running", Health: "healthy", RestartCount: 1}
	after := before
	after.RestartCount = 2
	generated := ContainerTransitionEvents("agent", "entity", before, after, now, now)
	generated = append(generated, generated...)
	normalized, err := Normalize(generated, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(normalized) != 1 || normalized[0].EventType != "container.restart" {
		t.Fatalf("events=%+v", normalized)
	}
	all := []Event{
		{ID: "1", EventType: "container.restart", EntityID: "entity", SourceID: "agent", OccurredAt: now.Add(-3 * time.Minute), ReceivedAt: now, DedupKey: "r1", Summary: "restart"},
		{ID: "2", EventType: "container.restart", EntityID: "entity", SourceID: "agent", OccurredAt: now.Add(-2 * time.Minute), ReceivedAt: now, DedupKey: "r2", Summary: "restart"},
		{ID: "3", EventType: "container.restart", EntityID: "entity", SourceID: "agent", OccurredAt: now.Add(-time.Minute), ReceivedAt: now, DedupKey: "r3", Summary: "restart"},
	}
	result, err := EvaluateRestartLoop(all, "entity", "running", now, 10*time.Minute, 3)
	if err != nil || !result.Firing || result.Reason != "restart_loop" {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}
func TestRestartLoopDoesNotFireForStoppedContainer(t *testing.T) {
	now := time.Date(2026, 8, 1, 22, 0, 0, 0, time.UTC)
	result, err := EvaluateRestartLoop(nil, "entity", "exited", now, 10*time.Minute, 3)
	if err != nil || result.Firing {
		t.Fatalf("result=%+v err=%v", result, err)
	}
}
func TestTopNStableUnderTiesAndStatusGridSorted(t *testing.T) {
	ranked, err := TopN([]ResourceSample{{ID: "b", Label: "B", CPUPercent: 10}, {ID: "a", Label: "A", CPUPercent: 10}, {ID: "c", Label: "C", CPUPercent: 20}}, 2, "cpu")
	if err != nil || len(ranked) != 2 || ranked[0].ID != "c" || ranked[1].ID != "a" {
		t.Fatalf("ranked=%+v err=%v", ranked, err)
	}
	grid := StatusGrid([]StatusItem{{ID: "b", State: "healthy"}, {ID: "a", State: "degraded"}, {ID: "c", State: "degraded"}})
	if len(grid) != 3 || grid[0].ID != "a" || grid[1].ID != "c" {
		t.Fatalf("grid=%+v", grid)
	}
}
