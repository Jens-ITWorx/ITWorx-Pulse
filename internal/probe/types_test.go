package probe

import "testing"

func TestDefinitionValidationAndHistoryShape(t *testing.T) {
	definition := Definition{ID: "probe", ServiceID: "service", Name: "HTTPS", Type: TypeHTTP, Target: Target{Scheme: "https", Host: "example.internal", Port: 443, Path: "/health"}, Interval: 30e9, Timeout: 5e9, Enabled: true, Revision: 1, ExpectedStatusCodes: []int{200, 204}}
	if err := definition.Validate(); err != nil {
		t.Fatal(err)
	}
	definition.Timeout = definition.Interval
	if err := definition.Validate(); err == nil {
		t.Fatal("expected timeout/interval validation")
	}
	definition.Timeout = 5e9
	definition.ExpectedStatusCodes = []int{700}
	if err := definition.Validate(); err == nil {
		t.Fatal("expected status validation")
	}
}
