package incident

import (
	"errors"
	"fmt"
	"html"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	MaxTitle     = 240
	MaxSummary   = 2000
	MaxRationale = 500
	MaxSignals   = 100
	MaxNote      = 2000
)

var (
	ErrInvalid       = errors.New("invalid incident")
	ErrNotFound      = errors.New("incident not found")
	ErrConflict      = errors.New("incident conflict")
	ErrUnavailable   = errors.New("incident repository unavailable")
	noteTags         = regexp.MustCompile(`<[^>]{0,200}>`)
	ownerUUIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
)

type Severity string

const (
	SeverityAttention Severity = "attention"
	SeverityDegraded  Severity = "degraded"
	SeverityCritical  Severity = "critical"
)

type Status string

const (
	StatusOpen         Status = "open"
	StatusAcknowledged Status = "acknowledged"
	StatusResolved     Status = "resolved"
)

type Signal struct {
	AlertID          string
	EntityID         string
	EntityType       string
	RuleName         string
	Severity         Severity
	State            string
	Summary          string
	ObservedAt       time.Time
	ParentEntityID   string
	DependencyOutage bool
	Labels           map[string]string
}

type Association struct {
	AlertID           string    `json:"alertId"`
	Rationale         string    `json:"rationale"`
	Confidence        float64   `json:"confidence"`
	CorrelationMethod string    `json:"correlationMethod"`
	Manual            bool      `json:"manual"`
	AddedBy           string    `json:"addedBy,omitempty"`
	CreatedAt         time.Time `json:"createdAt"`
}

type EntityLink struct {
	EntityID   string    `json:"entityId"`
	Rationale  string    `json:"rationale"`
	Confidence float64   `json:"confidence"`
	CreatedAt  time.Time `json:"createdAt"`
}

type Note struct {
	ID         string    `json:"id"`
	IncidentID string    `json:"incidentId"`
	Author     string    `json:"author"`
	Body       string    `json:"body"`
	CreatedAt  time.Time `json:"createdAt"`
}

type Incident struct {
	ID                string        `json:"id"`
	CorrelationKey    string        `json:"correlationKey"`
	Title             string        `json:"title"`
	Summary           string        `json:"summary"`
	Severity          Severity      `json:"severity"`
	Status            Status        `json:"status"`
	StartedAt         time.Time     `json:"startedAt"`
	ResolvedAt        *time.Time    `json:"resolvedAt,omitempty"`
	OwnerUserID       string        `json:"ownerUserId,omitempty"`
	CorrelationMethod string        `json:"correlationMethod"`
	Confidence        float64       `json:"confidence"`
	Revision          int64         `json:"revision"`
	CreatedAt         time.Time     `json:"createdAt"`
	UpdatedAt         time.Time     `json:"updatedAt"`
	Alerts            []Association `json:"alerts,omitempty"`
	Entities          []EntityLink  `json:"entities,omitempty"`
	Notes             []Note        `json:"notes,omitempty"`
}

type Candidate struct {
	CorrelationKey    string
	Title             string
	Summary           string
	Severity          Severity
	StartedAt         time.Time
	Confidence        float64
	CorrelationMethod string
	Signals           []Signal
}

func SanitizeNote(value string) (string, error) {
	value = noteTags.ReplaceAllString(html.UnescapeString(value), "")
	value = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(value, "\r\n", "\n"), "\r", "\n"))
	if value == "" || len(value) > MaxNote {
		return "", fmt.Errorf("%w: note body is empty or too large", ErrInvalid)
	}
	return value, nil
}

func (signal Signal) Validate() error {
	if signal.AlertID == "" || signal.EntityID == "" || signal.RuleName == "" || len(signal.RuleName) > 160 || signal.Severity == "" || !validSeverity(signal.Severity) || signal.ObservedAt.IsZero() || len(signal.State) > 32 || len(signal.Summary) > MaxSummary {
		return fmt.Errorf("%w: signal fields are invalid", ErrInvalid)
	}
	if signal.State != "firing" && signal.State != "acknowledged" && signal.State != "unknown" && signal.State != "pending" {
		return fmt.Errorf("%w: signal state is not active", ErrInvalid)
	}
	if len(signal.Labels) > 20 {
		return fmt.Errorf("%w: signal label count is bounded", ErrInvalid)
	}
	return nil
}

func (candidate Candidate) Validate() error {
	if candidate.CorrelationKey == "" || len(candidate.CorrelationKey) > 255 || candidate.Title == "" || len(candidate.Title) > MaxTitle || len(candidate.Summary) > MaxSummary || !validSeverity(candidate.Severity) || candidate.StartedAt.IsZero() || candidate.Confidence < 0 || candidate.Confidence > 1 || candidate.CorrelationMethod == "" || len(candidate.CorrelationMethod) > 80 || len(candidate.Signals) < 1 || len(candidate.Signals) > MaxSignals {
		return fmt.Errorf("%w: candidate fields are invalid", ErrInvalid)
	}
	for _, signal := range candidate.Signals {
		if err := signal.Validate(); err != nil {
			return err
		}
	}
	return nil
}

func (incident Incident) Validate() error {
	if incident.ID == "" || incident.CorrelationKey == "" || len(incident.Title) < 1 || len(incident.Title) > MaxTitle || len(incident.Summary) > MaxSummary || !validSeverity(incident.Severity) || !validStatus(incident.Status) || incident.StartedAt.IsZero() || incident.CorrelationMethod == "" || len(incident.CorrelationMethod) > 80 || incident.Confidence < 0 || incident.Confidence > 1 || incident.Revision < 1 {
		return fmt.Errorf("%w: incident fields are invalid", ErrInvalid)
	}
	if incident.Status == StatusResolved && incident.ResolvedAt == nil {
		return fmt.Errorf("%w: resolved incident needs resolvedAt", ErrInvalid)
	}
	return nil
}

func validSeverity(value Severity) bool {
	return value == SeverityAttention || value == SeverityDegraded || value == SeverityCritical
}
func validStatus(value Status) bool {
	return value == StatusOpen || value == StatusAcknowledged || value == StatusResolved
}

func Correlate(signals []Signal, now time.Time) ([]Candidate, error) {
	if len(signals) < 1 || len(signals) > MaxSignals {
		return nil, fmt.Errorf("%w: signal count is bounded", ErrInvalid)
	}
	ordered := append([]Signal(nil), signals...)
	sort.SliceStable(ordered, func(i, j int) bool { return ordered[i].AlertID < ordered[j].AlertID })
	groups := map[string][]Signal{}
	methods := map[string]string{}
	for _, signal := range ordered {
		if err := signal.Validate(); err != nil {
			return nil, err
		}
		key, method := groupKey(signal)
		groups[key] = append(groups[key], signal)
		if _, ok := methods[key]; !ok || methodConfidence(method) > methodConfidence(methods[key]) {
			methods[key] = method
		}
	}
	keys := make([]string, 0, len(groups))
	for key := range groups {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	result := make([]Candidate, 0, len(keys))
	for _, key := range keys {
		items := groups[key]
		sort.SliceStable(items, func(i, j int) bool { return items[i].AlertID < items[j].AlertID })
		candidate := Candidate{CorrelationKey: key, CorrelationMethod: methods[key], Severity: SeverityAttention, Confidence: 1, StartedAt: items[0].ObservedAt, Signals: items}
		for _, signal := range items {
			if signal.ObservedAt.Before(candidate.StartedAt) {
				candidate.StartedAt = signal.ObservedAt
			}
			if severityRank(signal.Severity) > severityRank(candidate.Severity) {
				candidate.Severity = signal.Severity
			}
			confidence := methodConfidence(methods[key])
			if confidence < candidate.Confidence {
				candidate.Confidence = confidence
			}
		}
		candidate.Title, candidate.Summary = buildText(candidate, now)
		if err := candidate.Validate(); err != nil {
			return nil, err
		}
		result = append(result, candidate)
	}
	return result, nil
}

func groupKey(signal Signal) (string, string) {
	if signal.DependencyOutage {
		return "dependency:" + signal.EntityID, "primary_dependency"
	}
	if signal.ParentEntityID != "" {
		return "dependency:" + signal.ParentEntityID, "dependency_child"
	}
	if application := signal.Labels["application"]; application != "" {
		return "application:" + application, "same_application"
	}
	if host := signal.Labels["host"]; host != "" {
		return "host:" + host, "same_host"
	}
	return "entity:" + signal.EntityID, "same_entity"
}

func methodConfidence(method string) float64 {
	switch method {
	case "primary_dependency":
		return 1
	case "dependency_child":
		return .95
	case "same_entity":
		return .85
	case "same_application":
		return .75
	case "same_host":
		return .7
	default:
		return .5
	}
}
func severityRank(value Severity) int {
	switch value {
	case SeverityCritical:
		return 3
	case SeverityDegraded:
		return 2
	default:
		return 1
	}
}
func buildText(candidate Candidate, now time.Time) (string, string) {
	name := strings.TrimSpace(candidate.Signals[0].RuleName)
	if name == "" {
		name = "Incident"
	}
	return name, fmt.Sprintf("%d related alert signals correlated by %s at %s.", len(candidate.Signals), candidate.CorrelationMethod, now.UTC().Format(time.RFC3339))
}
