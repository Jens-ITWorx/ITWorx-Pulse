package alertcontrol

import (
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"
)

const (
	MaxName          = 160
	MaxReason        = 500
	MaxOwner         = 255
	MaxMatcherKeys   = 20
	MaxMatcherValues = 50
	MaxDuration      = 365 * 24 * time.Hour
)

var (
	ErrInvalid     = errors.New("invalid alert control")
	ErrNotFound    = errors.New("alert control not found")
	ErrUnavailable = errors.New("alert control repository is unavailable")
	ErrConflict    = errors.New("alert control has already changed")
	keyPattern     = regexp.MustCompile(`^[a-zA-Z][a-zA-Z0-9_.:/-]{0,63}$`)
)

type Matcher struct {
	RuleIDs     []string          `json:"ruleIds,omitempty"`
	EntityIDs   []string          `json:"entityIds,omitempty"`
	EntityTypes []string          `json:"entityTypes,omitempty"`
	Severities  []string          `json:"severities,omitempty"`
	Labels      map[string]string `json:"labels,omitempty"`
}

type Signal struct {
	InstanceID string            `json:"instanceId"`
	RuleID     string            `json:"ruleId"`
	EntityID   string            `json:"entityId,omitempty"`
	Severity   string            `json:"severity"`
	Labels     map[string]string `json:"labels,omitempty"`
}

type State string

const (
	StateScheduled State = "scheduled"
	StateActive    State = "active"
	StateExpired   State = "expired"
	StateRevoked   State = "revoked"
)

type Silence struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	Reason    string     `json:"reason"`
	Owner     string     `json:"owner"`
	Matchers  Matcher    `json:"matchers"`
	StartsAt  time.Time  `json:"startsAt"`
	ExpiresAt time.Time  `json:"expiresAt"`
	State     State      `json:"state"`
	CreatedBy string     `json:"createdBy"`
	CreatedAt time.Time  `json:"createdAt"`
	RevokedBy string     `json:"revokedBy,omitempty"`
	RevokedAt *time.Time `json:"revokedAt,omitempty"`
	ExpiredAt *time.Time `json:"expiredAt,omitempty"`
	Revision  int64      `json:"revision"`
}

type MaintenanceWindow struct {
	ID        string     `json:"id"`
	Name      string     `json:"name"`
	Reason    string     `json:"reason"`
	Selector  Matcher    `json:"selector"`
	StartsAt  time.Time  `json:"startsAt"`
	EndsAt    time.Time  `json:"endsAt"`
	State     State      `json:"state"`
	CreatedBy string     `json:"createdBy"`
	CreatedAt time.Time  `json:"createdAt"`
	RevokedBy string     `json:"revokedBy,omitempty"`
	RevokedAt *time.Time `json:"revokedAt,omitempty"`
	ExpiredAt *time.Time `json:"expiredAt,omitempty"`
	Revision  int64      `json:"revision"`
}

type Preview struct {
	Matched      bool     `json:"matched"`
	MatchedCount int      `json:"matchedCount"`
	InstanceIDs  []string `json:"instanceIds"`
}

func NewID() string {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "00000000-0000-4000-8000-000000000000"
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return fmt.Sprintf("%s-%s-%s-%s-%s", hex.EncodeToString(b[0:4]), hex.EncodeToString(b[4:6]), hex.EncodeToString(b[6:8]), hex.EncodeToString(b[8:10]), hex.EncodeToString(b[10:16]))
}

func (m Matcher) Validate() error {
	count := len(m.RuleIDs) + len(m.EntityIDs) + len(m.EntityTypes) + len(m.Severities) + len(m.Labels)
	if count > MaxMatcherKeys {
		return fmt.Errorf("%w: too many matcher keys", ErrInvalid)
	}
	for _, values := range [][]string{m.RuleIDs, m.EntityIDs, m.EntityTypes, m.Severities} {
		if len(values) > MaxMatcherValues {
			return fmt.Errorf("%w: too many matcher values", ErrInvalid)
		}
		seen := make(map[string]struct{}, len(values))
		for _, value := range values {
			if err := validateValue(value); err != nil {
				return err
			}
			if _, ok := seen[value]; ok {
				return fmt.Errorf("%w: duplicate matcher value", ErrInvalid)
			}
			seen[value] = struct{}{}
		}
	}
	if len(m.Labels) > MaxMatcherValues {
		return fmt.Errorf("%w: too many label matchers", ErrInvalid)
	}
	for key, value := range m.Labels {
		if !keyPattern.MatchString(key) {
			return fmt.Errorf("%w: invalid label key", ErrInvalid)
		}
		if err := validateValue(value); err != nil {
			return err
		}
	}
	return nil
}

func validateValue(value string) error {
	if value == "" || len(value) > 160 || strings.ContainsAny(value, "\r\n\x00") {
		return fmt.Errorf("%w: invalid matcher value", ErrInvalid)
	}
	return nil
}

func (m Matcher) Matches(signal Signal) bool {
	return containsOrWildcard(m.RuleIDs, signal.RuleID) && containsOrWildcard(m.EntityIDs, signal.EntityID) && containsOrWildcard(m.Severities, signal.Severity) && containsOrWildcard(m.EntityTypes, signal.Labels["entity.type"]) && labelsMatch(m.Labels, signal.Labels)
}

func containsOrWildcard(values []string, value string) bool {
	if len(values) == 0 {
		return true
	}
	for _, item := range values {
		if item == value {
			return true
		}
	}
	return false
}
func labelsMatch(expected, actual map[string]string) bool {
	for key, value := range expected {
		if actual[key] != value {
			return false
		}
	}
	return true
}

func (s Silence) Validate(now time.Time) error {
	if err := validateCommon(s.Name, s.Reason, s.StartsAt, s.ExpiresAt, s.Matchers); err != nil {
		return err
	}
	if s.Owner == "" || len(s.Owner) > MaxOwner {
		return fmt.Errorf("%w: invalid owner", ErrInvalid)
	}
	return nil
}

func (w MaintenanceWindow) Validate(now time.Time) error {
	return validateCommon(w.Name, w.Reason, w.StartsAt, w.EndsAt, w.Selector)
}

func validateCommon(name, reason string, starts, ends time.Time, matcher Matcher) error {
	if strings.TrimSpace(name) == "" || len(name) > MaxName || strings.ContainsAny(name, "\r\n\x00") {
		return fmt.Errorf("%w: invalid name", ErrInvalid)
	}
	if strings.TrimSpace(reason) == "" || len(reason) > MaxReason || strings.ContainsAny(reason, "\r\n\x00") {
		return fmt.Errorf("%w: invalid reason", ErrInvalid)
	}
	if starts.IsZero() || ends.IsZero() || !ends.After(starts) || ends.Sub(starts) > MaxDuration {
		return fmt.Errorf("%w: invalid expiry window", ErrInvalid)
	}
	if err := matcher.Validate(); err != nil {
		return err
	}
	return nil
}

func (s Silence) StateAt(now time.Time) State {
	return temporalState(s.StartsAt, s.ExpiresAt, s.RevokedAt, s.ExpiredAt, now)
}
func (w MaintenanceWindow) StateAt(now time.Time) State {
	return temporalState(w.StartsAt, w.EndsAt, w.RevokedAt, w.ExpiredAt, now)
}
func temporalState(starts, ends time.Time, revoked, expired *time.Time, now time.Time) State {
	if revoked != nil {
		return StateRevoked
	}
	if expired != nil || !now.Before(ends) {
		return StateExpired
	}
	if now.Before(starts) {
		return StateScheduled
	}
	return StateActive
}

func (s Silence) Matches(signal Signal, now time.Time) bool {
	return s.StateAt(now) == StateActive && s.Matchers.Matches(signal)
}
func (w MaintenanceWindow) Matches(signal Signal, now time.Time) bool {
	return w.StateAt(now) == StateActive && w.Selector.Matches(signal)
}

func PreviewSignals(m Matcher, signals []Signal) (Preview, error) {
	if err := m.Validate(); err != nil {
		return Preview{}, err
	}
	ids := make([]string, 0, len(signals))
	seen := make(map[string]struct{}, len(signals))
	for _, signal := range signals {
		if signal.InstanceID == "" {
			return Preview{}, fmt.Errorf("%w: signal instance id is required", ErrInvalid)
		}
		if m.Matches(signal) {
			if _, ok := seen[signal.InstanceID]; !ok {
				ids = append(ids, signal.InstanceID)
				seen[signal.InstanceID] = struct{}{}
			}
		}
	}
	sort.Strings(ids)
	return Preview{Matched: len(ids) > 0, MatchedCount: len(ids), InstanceIDs: ids}, nil
}
