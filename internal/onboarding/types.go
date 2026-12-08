package onboarding

import "time"

const (
	SchemaVersion = 1
	StateKey      = "onboarding.v1"
	DefaultSlug   = "overview"
)

type State struct {
	SchemaVersion   int       `json:"schemaVersion"`
	Completed       bool      `json:"completed"`
	Step            string    `json:"step"`
	DashboardChoice string    `json:"dashboardChoice"`
	RulesChoice     string    `json:"rulesChoice"`
	DashboardID     string    `json:"dashboardId,omitempty"`
	RulesReady      bool      `json:"rulesReady"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

type Choice struct {
	Dashboard string `json:"dashboard"`
	Rules     string `json:"rules"`
}

type Capability struct {
	ID     string `json:"id"`
	State  string `json:"state"`
	Detail string `json:"detail"`
}

type Status struct {
	State        State        `json:"state"`
	Capabilities []Capability `json:"capabilities"`
	Resume       bool         `json:"resume"`
}
