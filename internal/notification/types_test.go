package notification

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestNotificationTemplateAndSecretBoundaries(t *testing.T) {
	rendered, err := RenderTemplate("recovery", "Alert {{.name}} recovered", map[string]string{"name": "disk-1"})
	if err != nil || rendered != "Alert disk-1 recovered" {
		t.Fatalf("rendered=%q err=%v", rendered, err)
	}
	if _, err := RenderTemplate("missing", "{{.missing}}", map[string]string{}); !errors.Is(err, ErrInvalid) {
		t.Fatalf("missing template key error=%v", err)
	}
	if _, err := RenderTemplate("large", strings.Repeat("x", MaxBody+1), nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("large template error=%v", err)
	}
	if err := (SecretRef{ID: "vault://notifications/webhook"}).Validate(); err != nil {
		t.Fatal(err)
	}
	if err := (SecretRef{ID: "plain-secret-value"}).Validate(); err != nil {
		t.Fatal(err)
	}
	redacted := RedactError(errors.New("request token=abc123 password=hunter2 authorization=Bearer xyz"))
	if strings.Contains(redacted, "abc123") || strings.Contains(redacted, "hunter2") || strings.Contains(redacted, "xyz") {
		t.Fatalf("secret leaked in redacted error: %q", redacted)
	}
}

func TestNotificationRecoveryAndMemoryChannel(t *testing.T) {
	channel := &MemoryChannel{}
	delivery := Delivery{ID: "delivery-1", EventType: EventRecovery, Subject: "Recovered", Body: "disk-1 recovered", IdempotencyKey: "alert-1:recovery", Attempt: 1}
	if err := channel.Send(context.Background(), delivery); err != nil {
		t.Fatal(err)
	}
	if len(channel.Deliveries) != 1 || channel.Deliveries[0].EventType != EventRecovery {
		t.Fatalf("memory channel deliveries=%+v", channel.Deliveries)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := channel.Send(ctx, delivery); !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled send error=%v", err)
	}
}

func TestNotificationRateLimiterAndRetry(t *testing.T) {
	now := time.Unix(100, 0).UTC()
	limiter := &RateLimiter{Limit: 2, Window: time.Minute}
	if !limiter.Allow("actor:channel", now) || !limiter.Allow("actor:channel", now.Add(time.Second)) || limiter.Allow("actor:channel", now.Add(2*time.Second)) {
		t.Fatal("rate limiter did not enforce the window")
	}
	if !limiter.Allow("actor:channel", now.Add(time.Minute)) {
		t.Fatal("rate limiter did not reset")
	}
	if RetryDelay(1) != time.Second || RetryDelay(MaxAttempts) > 15*time.Minute {
		t.Fatal("retry delay bounds are invalid")
	}
}

func TestDispatcherTestActionIsRateLimitedAndRecoveryWorks(t *testing.T) {
	channel := &MemoryChannel{}
	dispatcher := Dispatcher{Channels: map[string]ChannelSender{"channel-1": channel}, Limiter: &RateLimiter{Limit: 1, Window: time.Minute}}
	delivery := Delivery{ID: "test-1", EventType: EventRecovery, Subject: "Recovered", Body: "recovered", IdempotencyKey: "test-1", Attempt: 1}
	now := time.Unix(100, 0).UTC()
	if err := dispatcher.Test(context.Background(), "operator", "channel-1", delivery, now); err != nil {
		t.Fatal(err)
	}
	if err := dispatcher.Test(context.Background(), "operator", "channel-1", delivery, now.Add(time.Second)); !errors.Is(err, ErrConflict) {
		t.Fatalf("second test action error=%v", err)
	}
	if len(channel.Deliveries) != 1 || channel.Deliveries[0].EventType != EventRecovery {
		t.Fatalf("recovery delivery=%+v", channel.Deliveries)
	}
}
