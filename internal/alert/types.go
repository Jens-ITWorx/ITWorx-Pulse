package alert

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/itworx/pulse/internal/metriccatalog"
)

const SchemaVersion = 1

const (
	SeverityAttention = "attention"
	SeverityDegraded  = "degraded"
	SeverityCritical  = "critical"
	UnknownRetain     = "retain-firing-as-unknown"
	UnknownBecome     = "become-unknown"
	UnknownIgnoreGap  = "ignore-short-gap"
)

var (
	ErrInvalidRule     = errors.New("invalid alert rule")
	ErrConflict        = errors.New("alert rule revision conflict")
	ErrNotFound        = errors.New("alert rule not found")
	ErrUnavailable     = errors.New("alert rule repository is unavailable")
	semanticKeyPattern = regexp.MustCompile("^[a-zA-Z][a-zA-Z0-9_.-]*$")
	uuidPattern        = regexp.MustCompile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$")
)

type Condition struct {
	InputType         string   `json:"inputType"`
	Metric            string   `json:"metric,omitempty"`
	Operator          string   `json:"operator"`
	Threshold         any      `json:"threshold,omitempty"`
	RecoveryThreshold *float64 `json:"recoveryThreshold,omitempty"`
	Aggregation       string   `json:"aggregation,omitempty"`
	WindowSeconds     int      `json:"windowSeconds,omitempty"`
}

type Message struct {
	TitleKey string `json:"titleKey"`
	BodyKey  string `json:"bodyKey"`
}

type Document struct {
	SchemaVersion             int            `json:"schemaVersion"`
	ID                        string         `json:"id"`
	Name                      string         `json:"name"`
	Enabled                   bool           `json:"enabled"`
	Severity                  string         `json:"severity"`
	Scope                     map[string]any `json:"scope"`
	Condition                 Condition      `json:"condition"`
	EvaluationIntervalSeconds int            `json:"evaluationIntervalSeconds"`
	PendingSeconds            int            `json:"pendingSeconds"`
	ResolveSeconds            int            `json:"resolveSeconds"`
	CooldownSeconds           int            `json:"cooldownSeconds,omitempty"`
	UnknownBehavior           string         `json:"unknownBehavior"`
	GroupBy                   []string       `json:"groupBy,omitempty"`
	SuppressWhen              []string       `json:"suppressWhen,omitempty"`
	Message                   Message        `json:"message"`
}

type Rule struct {
	Document
	Revision       int64     `json:"revision"`
	CurrentVersion int       `json:"currentVersion"`
	CreatedBy      string    `json:"createdBy,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
	UpdatedAt      time.Time `json:"updatedAt"`
}

type Version struct {
	ID            string    `json:"id"`
	RuleID        string    `json:"ruleId"`
	VersionNumber int       `json:"versionNumber"`
	Document      Document  `json:"document"`
	ChangeSummary string    `json:"changeSummary"`
	CreatedBy     string    `json:"createdBy,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
}

type PreviewRequest struct {
	Value        any    `json:"value,omitempty"`
	Unknown      bool   `json:"unknown,omitempty"`
	CurrentState string `json:"currentState,omitempty"`
}

type PreviewResult struct {
	WouldFire bool   `json:"wouldFire"`
	State     string `json:"state"`
	Reason    string `json:"reason"`
}

func (d Document) Validate(registry metriccatalog.Registry) error {
	if d.SchemaVersion != SchemaVersion {
		return invalid("schemaVersion", "must be 1")
	}
	if !uuidPattern.MatchString(d.ID) {
		return invalid("id", "must be a UUID")
	}
	if strings.TrimSpace(d.Name) != d.Name || d.Name == "" || len(d.Name) > 160 || strings.ContainsAny(d.Name, "\r\n") {
		return invalid("name", "must be 1-160 characters without line breaks")
	}
	if !oneOf(d.Severity, SeverityAttention, SeverityDegraded, SeverityCritical) {
		return invalid("severity", "is unsupported")
	}
	if len(d.Scope) > 20 {
		return invalid("scope", "has too many keys")
	}
	for key, value := range d.Scope {
		if len(key) == 0 || len(key) > 80 || !semanticKeyPattern.MatchString(key) {
			return invalid("scope", "contains an invalid key")
		}
		if err := validateValue(value, 160); err != nil {
			return invalid("scope", err.Error())
		}
	}
	if d.EvaluationIntervalSeconds < 5 || d.EvaluationIntervalSeconds > 3600 {
		return invalid("evaluationIntervalSeconds", "must be between 5 and 3600")
	}
	if d.PendingSeconds < 0 || d.PendingSeconds > 2592000 || d.ResolveSeconds < 0 || d.ResolveSeconds > 2592000 {
		return invalid("pendingSeconds", "is out of range")
	}
	if d.CooldownSeconds < 0 || d.CooldownSeconds > 2592000 {
		return invalid("cooldownSeconds", "is out of range")
	}

	if !oneOf(d.UnknownBehavior, UnknownRetain, UnknownBecome, UnknownIgnoreGap) {
		return invalid("unknownBehavior", "is unsupported")
	}
	if len(d.GroupBy) > 10 || uniqueStrings(d.GroupBy, 80) != nil {
		return invalid("groupBy", "must contain at most 10 unique bounded keys")
	}
	if len(d.SuppressWhen) > 20 || uniqueStrings(d.SuppressWhen, 160) != nil {
		return invalid("suppressWhen", "must contain at most 20 unique bounded rules")
	}
	if len(d.Message.TitleKey) == 0 || len(d.Message.TitleKey) > 160 || len(d.Message.BodyKey) == 0 || len(d.Message.BodyKey) > 160 {
		return invalid("message", "titleKey and bodyKey are required and bounded")
	}
	if err := d.Condition.validate(registry); err != nil {
		return err
	}
	return nil
}

func (c Condition) validate(registry metriccatalog.Registry) error {
	if !oneOf(c.InputType, "metric", "entity-status", "event", "datasource-health") {
		return invalid("condition.inputType", "is unsupported")
	}
	if !oneOf(c.Operator, ">", ">=", "<", "<=", "==", "!=", "matches", "absent") {
		return invalid("condition.operator", "is unsupported")
	}
	if c.InputType == "metric" {
		if c.Metric == "" || strings.ContainsAny(c.Metric, "{};$()[]") || len(c.Metric) > 160 {
			return invalid("condition.metric", "must be a semantic metric name")
		}
		if _, ok := registry.Find(c.Metric); !ok {
			return invalid("condition.metric", "is not in the semantic metric catalog")
		}
	} else if c.Metric != "" {
		return invalid("condition.metric", "is only valid for metric input")
	}
	if c.Aggregation != "" && !oneOf(c.Aggregation, "none", "avg", "sum", "min", "max", "rate", "increase", "count", "p50", "p95", "p99") {
		return invalid("condition.aggregation", "is unsupported")
	}
	if c.Aggregation == "count" && c.InputType != "event" {
		return invalid("condition.aggregation", "count is only valid for event input")
	}
	if c.WindowSeconds < 0 || c.WindowSeconds > 2592000 {
		return invalid("condition.windowSeconds", "is out of range")
	}
	if c.Operator == "matches" {
		value, ok := c.Threshold.(string)
		if !ok || len(value) == 0 || len(value) > 160 {
			return invalid("condition.threshold", "matches requires a bounded pattern")
		}
		if _, err := regexp.Compile(value); err != nil {
			return invalid("condition.threshold", "contains an invalid pattern")
		}
	} else if c.Operator == "absent" {
		if c.Threshold != nil {
			return invalid("condition.threshold", "absent does not accept a threshold")
		}
	} else if !isNumber(c.Threshold) && !(c.Operator == "==" || c.Operator == "!=" && isComparableString(c.Threshold)) {
		return invalid("condition.threshold", "a numeric threshold is required")
	}
	if c.RecoveryThreshold != nil {
		if math.IsNaN(*c.RecoveryThreshold) || math.IsInf(*c.RecoveryThreshold, 0) {
			return invalid("condition.recoveryThreshold", "must be finite")
		}
		if !oneOf(c.Operator, ">", ">=", "<", "<=") || !isNumber(c.Threshold) {
			return invalid("condition.recoveryThreshold", "requires a numeric ordered condition")
		}
		threshold, _ := number(c.Threshold)
		if (c.Operator == ">" || c.Operator == ">=") && *c.RecoveryThreshold >= threshold {
			return invalid("condition.recoveryThreshold", "must be below the firing threshold")
		}
		if (c.Operator == "<" || c.Operator == "<=") && *c.RecoveryThreshold <= threshold {
			return invalid("condition.recoveryThreshold", "must be above the firing threshold")
		}
	}
	return nil
}

func (d Document) MarshalCanonical() ([]byte, error) {
	if d.Scope == nil {
		d.Scope = map[string]any{}
	}
	if d.GroupBy == nil {
		d.GroupBy = []string{}
	}
	if d.SuppressWhen == nil {
		d.SuppressWhen = []string{}
	}
	return json.Marshal(d)
}

func DecodeDocument(data []byte, registry metriccatalog.Registry) (Document, error) {
	if len(data) == 0 || len(data) > 2<<20 {
		return Document{}, invalid("document", "is empty or too large")
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var document Document
	if err := decoder.Decode(&document); err != nil {
		return Document{}, fmt.Errorf("%w: document: %v", ErrInvalidRule, err)
	}
	var extra any
	if err := decoder.Decode(&extra); err != io.EOF {
		return Document{}, invalid("document", "contains multiple JSON values")
	}
	if err := document.Validate(registry); err != nil {
		return Document{}, err
	}
	return document, nil
}

func Preview(document Document, request PreviewRequest, registry metriccatalog.Registry) (PreviewResult, error) {
	if err := document.Validate(registry); err != nil {
		return PreviewResult{}, err
	}
	if request.Unknown {
		if document.UnknownBehavior == UnknownRetain {
			return PreviewResult{State: "unknown", Reason: "unknown_input_retains_last_state"}, nil
		}
		return PreviewResult{State: "unknown", Reason: "unknown_input"}, nil
	}
	active := request.CurrentState == string(StateFiring) || request.CurrentState == string(StateAcknowledged) || request.CurrentState == string(StateUnknown)
	fire, err := document.Condition.Evaluate(request.Value, active)
	if err != nil {
		return PreviewResult{}, err
	}
	state := "inactive"
	if fire {
		state = "firing"
	}
	return PreviewResult{WouldFire: fire, State: state, Reason: "condition_evaluated"}, nil
}

func (c Condition) Evaluate(value any, active bool) (bool, error) {
	threshold := c.Threshold
	operator := c.Operator
	if active && c.RecoveryThreshold != nil {
		threshold = *c.RecoveryThreshold
		if operator == ">" || operator == ">=" {
			operator = ">="
		}
		if operator == "<" || operator == "<=" {
			operator = "<="
		}
	}
	return compare(operator, value, threshold)
}
func compare(operator string, value, threshold any) (bool, error) {
	if operator == "absent" {
		return value == nil, nil
	}
	if operator == "matches" {
		left, ok := value.(string)
		right, ok2 := threshold.(string)
		if !ok || !ok2 {
			return false, invalid("preview", "matches requires string input")
		}
		matched, err := regexp.MatchString(right, left)
		return matched, err
	}
	if left, ok := number(value); ok {
		right, ok := number(threshold)
		if !ok {
			return false, invalid("preview", "numeric threshold is required")
		}
		switch operator {
		case ">":
			return left > right, nil
		case ">=":
			return left >= right, nil
		case "<":
			return left < right, nil
		case "<=":
			return left <= right, nil
		case "==":
			return left == right, nil
		case "!=":
			return left != right, nil
		}
	}
	if operator == "==" || operator == "!=" {
		equal := fmt.Sprint(value) == fmt.Sprint(threshold)
		if operator == "!=" {
			equal = !equal
		}
		return equal, nil
	}
	return false, invalid("preview", "value type does not support operator")
}

func number(value any) (float64, bool) {
	switch value := value.(type) {
	case float64:
		return value, !math.IsNaN(value) && !math.IsInf(value, 0)
	case float32:
		return float64(value), true
	case int:
		return float64(value), true
	case int64:
		return float64(value), true
	case json.Number:
		parsed, err := value.Float64()
		return parsed, err == nil
	default:
		return 0, false
	}
}

func isNumber(value any) bool           { _, ok := number(value); return ok }
func isComparableString(value any) bool { _, ok := value.(string); return ok }

func validateValue(value any, maxString int) error {
	switch value := value.(type) {
	case nil, bool:
		return nil
	case string:
		if len(value) > maxString || strings.ContainsAny(value, "\r\n") {
			return errors.New("contains an unsafe string")
		}
	case float64:
		if math.IsNaN(value) || math.IsInf(value, 0) {
			return errors.New("contains a non-finite number")
		}
	case []any:
		if len(value) > 20 {
			return errors.New("contains too many values")
		}
		for _, item := range value {
			if err := validateValue(item, maxString); err != nil {
				return err
			}
		}
	case map[string]any:
		if len(value) > 20 {
			return errors.New("contains too many keys")
		}
		keys := make([]string, 0, len(value))
		for key, item := range value {
			keys = append(keys, key)
			if err := validateValue(item, maxString); err != nil {
				return err
			}
		}
		sort.Strings(keys)
	default:
		return errors.New("contains an unsupported value")
	}
	return nil
}

func uniqueStrings(values []string, max int) error {
	seen := map[string]struct{}{}
	for _, value := range values {
		if len(value) == 0 || len(value) > max || strings.TrimSpace(value) != value || strings.ContainsAny(value, "\r\n") {
			return errors.New("contains an invalid value")
		}
		if _, ok := seen[value]; ok {
			return errors.New("contains duplicate values")
		}
		seen[value] = struct{}{}
	}
	return nil
}

func oneOf(value string, allowed ...string) bool {
	for _, item := range allowed {
		if value == item {
			return true
		}
	}
	return false
}

func invalid(field, detail string) error {
	return fmt.Errorf("%w: %s %s", ErrInvalidRule, field, detail)
}

func NewID() string {
	var raw [16]byte
	if _, err := rand.Read(raw[:]); err != nil {
		return "00000000-0000-4000-8000-000000000000"
	}
	raw[6] = (raw[6] & 0x0f) | 0x40
	raw[8] = (raw[8] & 0x3f) | 0x80
	encoded := hex.EncodeToString(raw[:])
	return encoded[0:8] + "-" + encoded[8:12] + "-" + encoded[12:16] + "-" + encoded[16:20] + "-" + encoded[20:32]
}
