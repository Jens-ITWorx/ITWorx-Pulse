package alertcontrol

import (
	"testing"
	"time"
)

func TestMatcherIsBoundedAndDeterministic(t *testing.T) {
	m := Matcher{RuleIDs: []string{"rule-a"}, EntityTypes: []string{"host"}, Labels: map[string]string{"source.type": "prometheus"}}
	if err := m.Validate(); err != nil {
		t.Fatal(err)
	}
	signal := Signal{InstanceID: "instance-1", RuleID: "rule-a", Severity: "critical", Labels: map[string]string{"entity.type": "host", "source.type": "prometheus"}}
	if !m.Matches(signal) {
		t.Fatal("matcher should match signal")
	}
	signal.Labels["source.type"] = "agent"
	if m.Matches(signal) {
		t.Fatal("matcher should reject different labels")
	}
}

func TestControlStateAndPreview(t *testing.T) {
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)
	control := Silence{ID: "silence-1", Name: "Deploy", Reason: "planned change", Owner: "operator", Matchers: Matcher{Severities: []string{"critical"}}, StartsAt: now, ExpiresAt: now.Add(time.Hour)}
	if got := control.StateAt(now); got != StateActive {
		t.Fatalf("state at start = %s", got)
	}
	if got := control.StateAt(now.Add(time.Hour)); got != StateExpired {
		t.Fatalf("state at expiry = %s", got)
	}
	if err := control.Validate(now); err != nil {
		t.Fatal(err)
	}
	preview, err := PreviewSignals(control.Matchers, []Signal{{InstanceID: "b", Severity: "critical"}, {InstanceID: "a", Severity: "critical"}, {InstanceID: "x", Severity: "attention"}})
	if err != nil {
		t.Fatal(err)
	}
	if preview.MatchedCount != 2 || preview.InstanceIDs[0] != "a" || preview.InstanceIDs[1] != "b" {
		t.Fatalf("unexpected preview: %#v", preview)
	}
}

func TestControlValidationRejectsUnboundedExpiryAndMatchers(t *testing.T) {
	now := time.Now().UTC()
	window := MaintenanceWindow{Name: "window", Reason: "reason", Selector: Matcher{Labels: map[string]string{"bad key": "value"}}, StartsAt: now, EndsAt: now.Add(2 * MaxDuration)}
	if err := window.Validate(now); err == nil {
		t.Fatal("expected validation error")
	}
	matcher := Matcher{RuleIDs: make([]string, MaxMatcherValues+1)}
	if err := matcher.Validate(); err == nil {
		t.Fatal("expected matcher bound error")
	}
}
