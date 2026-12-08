package notification

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"sync"
	"text/template"
	"time"
)

const (
	MaxSubject  = 240
	MaxBody     = 8000
	MaxAttempts = 10
)

var (
	ErrInvalid           = errors.New("invalid notification")
	ErrNotFound          = errors.New("notification resource not found")
	ErrConflict          = errors.New("notification resource conflict")
	ErrUnavailable       = errors.New("notification repository unavailable")
	secretValuePattern   = regexp.MustCompile(`(?i)(secret|token|password)(\s*[:=]\s*)[^\s,;]+`)
	authorizationPattern = regexp.MustCompile(`(?i)(authorization)(\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+`)
)

type EventType string

const (
	EventFiring   EventType = "firing"
	EventRecovery EventType = "recovery"
	EventUnknown  EventType = "unknown"
)

type SecretRef struct {
	ID string `json:"id"`
}

func (ref SecretRef) Validate() error {
	if ref.ID == "" || len(ref.ID) > 255 || strings.ContainsAny(ref.ID, "\r\n\x00") {
		return fmt.Errorf("%w: invalid secret reference", ErrInvalid)
	}
	return nil
}

type Channel struct {
	ID            string         `json:"id"`
	Name          string         `json:"name"`
	Type          string         `json:"type"`
	Enabled       bool           `json:"enabled"`
	SecretRef     SecretRef      `json:"secretRef"`
	Configuration map[string]any `json:"configuration,omitempty"`
	Revision      int64          `json:"revision"`
	CreatedAt     time.Time      `json:"createdAt"`
	UpdatedAt     time.Time      `json:"updatedAt"`
}

func (channel Channel) Validate() error {
	if channel.ID == "" || channel.Name == "" || len(channel.Name) > 160 || channel.Type == "" || (channel.Type != "memory" && channel.Type != "webhook" && channel.Type != "email") {
		return fmt.Errorf("%w: invalid channel", ErrInvalid)
	}
	return channel.SecretRef.Validate()
}

type Delivery struct {
	ID             string
	EventType      EventType
	Subject        string
	Body           string
	IdempotencyKey string
	Attempt        int
}

func (delivery Delivery) Validate() error {
	if delivery.ID == "" || delivery.IdempotencyKey == "" || len(delivery.IdempotencyKey) > 255 || (delivery.EventType != EventFiring && delivery.EventType != EventRecovery && delivery.EventType != EventUnknown) || len(delivery.Subject) < 1 || len(delivery.Subject) > MaxSubject || len(delivery.Body) < 1 || len(delivery.Body) > MaxBody || delivery.Attempt < 1 {
		return fmt.Errorf("%w: invalid delivery", ErrInvalid)
	}
	return nil
}

type Outbox struct {
	ID             string     `json:"id"`
	IdempotencyKey string     `json:"idempotencyKey"`
	ChannelID      string     `json:"channelId"`
	EventType      EventType  `json:"eventType"`
	Subject        string     `json:"subject"`
	Body           string     `json:"body"`
	Status         string     `json:"status"`
	Attempts       int        `json:"attempts"`
	NextAttemptAt  time.Time  `json:"nextAttemptAt"`
	LastError      string     `json:"lastError,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
	DeliveredAt    *time.Time `json:"deliveredAt,omitempty"`
}

type ChannelSender interface {
	Send(context.Context, Delivery) error
}

type MemoryChannel struct {
	mu         sync.Mutex
	Deliveries []Delivery
	Failure    error
}

func (channel *MemoryChannel) Send(ctx context.Context, delivery Delivery) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := delivery.Validate(); err != nil {
		return err
	}
	channel.mu.Lock()
	defer channel.mu.Unlock()
	if channel.Failure != nil {
		return channel.Failure
	}
	channel.Deliveries = append(channel.Deliveries, delivery)
	return nil
}

func RenderTemplate(name, source string, data map[string]string) (string, error) {
	if name == "" || source == "" || len(source) > MaxBody {
		return "", fmt.Errorf("%w: invalid template", ErrInvalid)
	}
	parsed, err := template.New(name).Option("missingkey=error").Parse(source)
	if err != nil {
		return "", fmt.Errorf("%w: parse template", ErrInvalid)
	}
	var output strings.Builder
	if err := parsed.Execute(&output, data); err != nil {
		return "", fmt.Errorf("%w: execute template", ErrInvalid)
	}
	if output.Len() < 1 || output.Len() > MaxBody {
		return "", fmt.Errorf("%w: rendered body exceeds bounds", ErrInvalid)
	}
	return output.String(), nil
}

func RedactError(err error) string {
	if err == nil {
		return ""
	}
	value := authorizationPattern.ReplaceAllString(err.Error(), "$1=[redacted]")
	value = secretValuePattern.ReplaceAllString(value, "$1=[redacted]")
	value = strings.ReplaceAll(value, "\r", " ")
	value = strings.ReplaceAll(value, "\n", " ")
	if len(value) > 500 {
		return value[:500]
	}
	return value
}

type RateLimiter struct {
	mu      sync.Mutex
	entries map[string]rateEntry
	Limit   int
	Window  time.Duration
}
type rateEntry struct {
	Started time.Time
	Count   int
}

func (limiter *RateLimiter) Allow(key string, now time.Time) bool {
	if key == "" {
		return false
	}
	limiter.mu.Lock()
	defer limiter.mu.Unlock()
	if limiter.entries == nil {
		limiter.entries = map[string]rateEntry{}
	}
	window := limiter.Window
	if window <= 0 {
		window = time.Minute
	}
	limit := limiter.Limit
	if limit <= 0 {
		limit = 3
	}
	entry := limiter.entries[key]
	if entry.Started.IsZero() || !now.Before(entry.Started.Add(window)) {
		limiter.entries[key] = rateEntry{Started: now, Count: 1}
		return true
	}
	if entry.Count >= limit {
		return false
	}
	entry.Count++
	limiter.entries[key] = entry
	return true
}

func RetryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	if attempt > MaxAttempts {
		attempt = MaxAttempts
	}
	delay := time.Second << min(attempt-1, 9)
	if delay > 15*time.Minute {
		return 15 * time.Minute
	}
	return delay
}
func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
