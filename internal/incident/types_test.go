package incident

import (
	"strings"
	"testing"
	"time"
)

func TestCorrelatePrimaryDependencyWithDownstreamAlerts(t *testing.T) {
	now := time.Date(2026, 8, 2, 7, 0, 0, 0, time.UTC)
	signals := []Signal{
		{AlertID: "alert-downstream", EntityID: "service-1", ParentEntityID: "host-1", RuleName: "Service unreachable", Severity: SeverityDegraded, State: "firing", ObservedAt: now.Add(time.Second)},
		{AlertID: "alert-primary", EntityID: "host-1", RuleName: "Host unreachable", Severity: SeverityCritical, State: "firing", DependencyOutage: true, ObservedAt: now},
	}
	groups, err := Correlate(signals, now)
	if err != nil {
		t.Fatal(err)
	}
	if len(groups) != 1 || groups[0].CorrelationKey != "dependency:host-1" || groups[0].Severity != SeverityCritical {
		t.Fatalf("groups=%+v", groups)
	}
	if groups[0].CorrelationMethod != "primary_dependency" || groups[0].Confidence != 1 {
		t.Fatalf("correlation=%+v", groups[0])
	}
	if groups[0].Signals[0].AlertID != "alert-downstream" || groups[0].Signals[1].AlertID != "alert-primary" {
		t.Fatalf("signals are not deterministic: %+v", groups[0].Signals)
	}
}

func TestCorrelateIsDeterministicAndSeparatesUnrelatedSignals(t *testing.T) {
	now := time.Unix(10, 0).UTC()
	input := []Signal{
		{AlertID: "b", EntityID: "entity-2", RuleName: "App B", Severity: SeverityAttention, State: "firing", ObservedAt: now, Labels: map[string]string{"application": "app"}},
		{AlertID: "a", EntityID: "entity-1", RuleName: "App A", Severity: SeverityAttention, State: "firing", ObservedAt: now, Labels: map[string]string{"application": "app"}},
		{AlertID: "c", EntityID: "entity-3", RuleName: "Other", Severity: SeverityAttention, State: "unknown", ObservedAt: now},
	}
	groups, err := Correlate(input, now)
	if err != nil || len(groups) != 2 {
		t.Fatalf("groups=%+v err=%v", groups, err)
	}
	if groups[0].CorrelationKey != "application:app" || len(groups[0].Signals) != 2 || groups[0].Signals[0].AlertID != "a" {
		t.Fatalf("groups=%+v", groups)
	}
	if groups[1].CorrelationKey != "entity:entity-3" {
		t.Fatalf("groups=%+v", groups)
	}
}

func TestIncidentValidationAndStatus(t *testing.T) {
	now := time.Now().UTC()
	item := Incident{ID: "incident-1", CorrelationKey: "entity:1", Title: "title", Severity: SeverityCritical, Status: StatusOpen, StartedAt: now, CorrelationMethod: "same_entity", Confidence: .85, Revision: 1}
	if err := item.Validate(); err != nil {
		t.Fatal(err)
	}
	item.Status = StatusResolved
	if err := item.Validate(); err == nil {
		t.Fatal("resolved incident without timestamp was accepted")
	}
}
func TestSanitizeNote(t *testing.T) {
	sanitized, err := SanitizeNote("  <b>operator</b>\r\nconfirmed &amp; bounded  ")
	if err != nil || sanitized != "operator\nconfirmed & bounded" {
		t.Fatalf("sanitized=%q err=%v", sanitized, err)
	}
	if _, err := SanitizeNote("<b></b>"); err == nil {
		t.Fatal("empty sanitized note was accepted")
	}
	if _, err := SanitizeNote(strings.Repeat("x", MaxNote+1)); err == nil {
		t.Fatal("oversized note was accepted")
	}
}
