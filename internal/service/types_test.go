package service

import "testing"

func TestServiceAndDependencyValidation(t *testing.T) {
	if err := (Service{ID: "svc", Name: "Web", State: StateUnknown, Revision: 1}).Validate(); err != nil {
		t.Fatal(err)
	}
	if err := (Service{ID: "svc", Name: "Web", State: "healthy", Revision: 1}).Validate(); err == nil {
		t.Fatal("expected invalid service state")
	}
	if err := (Dependency{ID: "edge", ServiceID: "svc", DependsOnServiceID: "db", RelationType: RelationDependsOn, Confidence: .8}).Validate(); err != nil {
		t.Fatal(err)
	}
	if err := (Dependency{ID: "edge", ServiceID: "svc", DependsOnServiceID: "svc", RelationType: RelationDependsOn}).Validate(); err == nil {
		t.Fatal("expected self dependency rejection")
	}
}
