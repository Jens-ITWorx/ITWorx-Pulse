package alert

import (
	"errors"
	"testing"

	"github.com/itworx/pulse/internal/metriccatalog"
)

func validDocument(t *testing.T) (Document, metriccatalog.Registry) {
	t.Helper()
	registry, err := metriccatalog.DefaultRegistry()
	if err != nil {
		t.Fatal(err)
	}
	return Document{
		SchemaVersion: 1, ID: NewID(), Name: "CPU aandacht", Enabled: false, Severity: SeverityAttention,
		Scope:                     map[string]any{"entityType": "host"},
		Condition:                 Condition{InputType: "metric", Metric: registry.Metrics()[0].SemanticName, Operator: ">", Threshold: float64(80), Aggregation: "avg", WindowSeconds: 60},
		EvaluationIntervalSeconds: 30, PendingSeconds: 60, ResolveSeconds: 120, CooldownSeconds: 60, UnknownBehavior: UnknownRetain,
		GroupBy: []string{"instance"}, SuppressWhen: []string{"maintenance"}, Message: Message{TitleKey: "alerts.cpu.title", BodyKey: "alerts.cpu.body"},
	}, registry
}

func TestDocumentValidationRejectsRawPromQLAndUnknownMetric(t *testing.T) {
	document, registry := validDocument(t)
	document.Condition.Metric = "rate(node_cpu_seconds_total[5m])"
	if !errors.Is(document.Validate(registry), ErrInvalidRule) {
		t.Fatal("expected raw query rejection")
	}
	document.Condition.Metric = "pulse.not_in_catalog"
	if !errors.Is(document.Validate(registry), ErrInvalidRule) {
		t.Fatal("expected unknown metric rejection")
	}
}

func TestPreviewHasDeterministicNoSideEffectEvaluation(t *testing.T) {
	document, registry := validDocument(t)
	result, err := Preview(document, PreviewRequest{Value: float64(90)}, registry)
	if err != nil {
		t.Fatal(err)
	}
	if !result.WouldFire || result.State != "firing" || result.Reason != "condition_evaluated" {
		t.Fatalf("unexpected preview: %#v", result)
	}
	unknown, err := Preview(document, PreviewRequest{Unknown: true}, registry)
	if err != nil {
		t.Fatal(err)
	}
	if unknown.WouldFire || unknown.State != "unknown" || unknown.Reason != "unknown_input_retains_last_state" {
		t.Fatalf("unexpected unknown preview: %#v", unknown)
	}
}

func TestDecodeDocumentRejectsUnknownFields(t *testing.T) {
	_, registry := validDocument(t)
	if _, err := DecodeDocument([]byte("{\"schemaVersion\":1,\"id\":\""+NewID()+"\",\"name\":\"x\",\"unsafeQuery\":\"rate(foo[5m])\"}"), registry); !errors.Is(err, ErrInvalidRule) {
		t.Fatal("expected unknown field rejection")
	}
}

func TestConditionEvaluatorAppliesDiskTemperatureHysteresisAtBoundaries(t *testing.T) {
	document, registry := validDocument(t)
	document.Condition.Operator = ">="
	document.Condition.Threshold = float64(50)
	recovery := float64(46)
	document.Condition.RecoveryThreshold = &recovery
	if err := document.Validate(registry); err != nil {
		t.Fatal(err)
	}
	if firing, err := document.Condition.Evaluate(float64(49), false); err != nil || firing {
		t.Fatalf("activation at 49 = %v, %v; want false", firing, err)
	}
	for _, value := range []float64{49, 46} {
		firing, err := document.Condition.Evaluate(value, true)
		if err != nil || !firing {
			t.Fatalf("active evaluation at %v = %v, %v; want true", value, firing, err)
		}
	}
	if firing, err := document.Condition.Evaluate(float64(45.999), true); err != nil || firing {
		t.Fatalf("recovery at 45.999 = %v, %v; want false", firing, err)
	}
	recovery = 50
	if err := document.Validate(registry); !errors.Is(err, ErrInvalidRule) {
		t.Fatalf("inverted recovery threshold error = %v, want ErrInvalidRule", err)
	}
}
