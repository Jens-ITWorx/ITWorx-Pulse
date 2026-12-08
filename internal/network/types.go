package network

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/itworx/pulse/internal/host"
	"github.com/itworx/pulse/internal/service"
)

const ContractVersion = "v1"

const (
	ScopeInternal = "internal"
	ScopeGateway  = "gateway"
	ScopeDNS      = "dns"
	ScopeInternet = "internet"

	StateUp       = "up"
	StateDegraded = "degraded"
	StateDown     = "down"
	StateUnknown  = "unknown"
)

type Interface struct {
	Name     string `json:"name"`
	State    string `json:"state"`
	RxBytes  uint64 `json:"rxBytes"`
	TxBytes  uint64 `json:"txBytes"`
	RxErrors uint64 `json:"rxErrors"`
	TxErrors uint64 `json:"txErrors"`
	RxDrops  uint64 `json:"rxDrops"`
	TxDrops  uint64 `json:"txDrops"`
}

type Health struct {
	Scope              string    `json:"scope"`
	State              string    `json:"state"`
	CapabilityState    string    `json:"capabilityState"`
	ConfigurationState string    `json:"configurationState"`
	Reason             string    `json:"reason,omitempty"`
	SourceID           string    `json:"sourceId,omitempty"`
	Freshness          string    `json:"freshness"`
	ObservedAt         time.Time `json:"observedAt"`
	LatencyMS          *int      `json:"latencyMs,omitempty"`
}

type Certificate struct {
	ID                string     `json:"id"`
	ServiceID         string     `json:"serviceId"`
	ObservedAt        time.Time  `json:"observedAt"`
	ExpiresAt         *time.Time `json:"expiresAt,omitempty"`
	Issuer            string     `json:"issuer,omitempty"`
	Subject           string     `json:"subject,omitempty"`
	HostnameValid     *bool      `json:"hostnameValid,omitempty"`
	VerificationState string     `json:"verificationState"`
}

type Event struct {
	ID         string    `json:"id"`
	Scope      string    `json:"scope"`
	State      string    `json:"state"`
	Reason     string    `json:"reason,omitempty"`
	OccurredAt time.Time `json:"occurredAt"`
}

type Snapshot struct {
	ContractVersion string        `json:"contractVersion"`
	ObservedAt      time.Time     `json:"observedAt"`
	Source          Source        `json:"source"`
	Health          []Health      `json:"health"`
	Interfaces      []Interface   `json:"interfaces"`
	Certificates    []Certificate `json:"certificates"`
	Events          []Event       `json:"events"`
}

type Source struct {
	ID         string    `json:"id"`
	Freshness  string    `json:"freshness"`
	ObservedAt time.Time `json:"observedAt"`
	State      string    `json:"state"`
	Reason     string    `json:"reason,omitempty"`
}

type Signal struct {
	Scope      string
	State      string
	Reason     string
	SourceID   string
	Freshness  string
	ObservedAt time.Time
	LatencyMS  *int
}

type Limits struct {
	MaxInterfaces   int
	MaxCertificates int
	MaxEvents       int
}

func (l Limits) withDefaults() Limits {
	if l.MaxInterfaces == 0 {
		l.MaxInterfaces = 128
	}
	if l.MaxCertificates == 0 {
		l.MaxCertificates = 100
	}
	if l.MaxEvents == 0 {
		l.MaxEvents = 100
	}
	return l
}

func (l Limits) Validate() error {
	if l.MaxInterfaces < 1 || l.MaxInterfaces > 256 || l.MaxCertificates < 1 || l.MaxCertificates > 500 || l.MaxEvents < 1 || l.MaxEvents > 500 {
		return errors.New("network limits are outside safe bounds")
	}
	return nil
}

type Provider interface {
	Snapshot(context.Context) (Snapshot, error)
}

func BuildSnapshot(now time.Time, hostSnapshot host.Snapshot, serviceSnapshot service.Snapshot, signals []Signal, events []Event, limits Limits) (Snapshot, error) {
	limits = limits.withDefaults()
	if err := limits.Validate(); err != nil {
		return Snapshot{}, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC()
	interfaces := make([]Interface, 0, minInt(limits.MaxInterfaces, len(hostSnapshot.Network)))
	hostFresh := hostSnapshot.Source.Freshness == host.Fresh && hostSnapshot.Source.State != host.StatusUnknown
	for _, item := range hostSnapshot.Network {
		if len(interfaces) >= limits.MaxInterfaces || strings.TrimSpace(item.Name) == "" {
			break
		}
		state := normalizeState(item.State)
		if !hostFresh {
			state = StateUnknown
		}
		interfaces = append(interfaces, Interface{Name: item.Name, State: state, RxBytes: item.RxBytes, TxBytes: item.TxBytes, RxErrors: item.RxErrors, TxErrors: item.TxErrors, RxDrops: item.RxDrops, TxDrops: item.TxDrops})
	}
	sort.SliceStable(interfaces, func(i, j int) bool { return interfaces[i].Name < interfaces[j].Name })
	health := []Health{
		{Scope: ScopeInternal, State: internalState(hostSnapshot, hostFresh), CapabilityState: capabilityFromReason(hostSnapshot.Source.Reason), ConfigurationState: service.ConfigurationConfigured, Reason: internalReason(hostSnapshot, hostFresh), SourceID: hostSnapshot.Source.ID, Freshness: hostSnapshot.Source.Freshness, ObservedAt: timeValue(hostSnapshot.ObservedAt, now)},
		{Scope: ScopeGateway, State: StateUnknown, CapabilityState: service.CapabilityAvailable, ConfigurationState: service.ConfigurationNotConfigured, Reason: "not_configured", Freshness: "unavailable", ObservedAt: now},
		{Scope: ScopeDNS, State: dnsState(serviceSnapshot), CapabilityState: dnsCapability(serviceSnapshot), ConfigurationState: dnsConfiguration(serviceSnapshot), Reason: dnsReason(serviceSnapshot), Freshness: serviceFreshness(serviceSnapshot), ObservedAt: timeValue(serviceSnapshot.ObservedAt, now)},
		{Scope: ScopeInternet, State: StateUnknown, CapabilityState: service.CapabilityAvailable, ConfigurationState: service.ConfigurationNotConfigured, Reason: "not_configured", Freshness: "unavailable", ObservedAt: now},
	}
	for _, signal := range signals {
		if err := validateSignal(signal); err != nil {
			return Snapshot{}, err
		}
		for index := range health {
			if health[index].Scope == signal.Scope {
				health[index] = Health{Scope: signal.Scope, State: normalizeState(signal.State), CapabilityState: service.CapabilityAvailable, ConfigurationState: service.ConfigurationConfigured, Reason: boundText(signal.Reason, 128), SourceID: boundText(signal.SourceID, 128), Freshness: boundText(signal.Freshness, 32), ObservedAt: timeValue(signal.ObservedAt, now), LatencyMS: boundedLatency(signal.LatencyMS)}
			}
		}
	}
	certificates := certificatesFromServices(serviceSnapshot, limits.MaxCertificates)
	boundedEvents := append([]Event(nil), events...)
	if len(boundedEvents) > limits.MaxEvents {
		boundedEvents = boundedEvents[:limits.MaxEvents]
	}
	sort.SliceStable(boundedEvents, func(i, j int) bool {
		if !boundedEvents[i].OccurredAt.Equal(boundedEvents[j].OccurredAt) {
			return boundedEvents[i].OccurredAt.After(boundedEvents[j].OccurredAt)
		}
		return boundedEvents[i].ID < boundedEvents[j].ID
	})
	return Snapshot{ContractVersion: ContractVersion, ObservedAt: now, Source: Source{ID: "network-aggregate", Freshness: aggregateFreshness(hostSnapshot, serviceSnapshot), ObservedAt: now, State: aggregateState(health)}, Health: health, Interfaces: interfaces, Certificates: certificates, Events: boundedEvents}, nil
}

func validateSignal(signal Signal) error {
	if signal.Scope != ScopeInternal && signal.Scope != ScopeGateway && signal.Scope != ScopeDNS && signal.Scope != ScopeInternet {
		return errors.New("network signal scope is invalid")
	}
	if signal.State != StateUp && signal.State != StateDegraded && signal.State != StateDown && signal.State != StateUnknown {
		return errors.New("network signal state is invalid")
	}
	if signal.LatencyMS != nil && *signal.LatencyMS < 0 {
		return errors.New("network signal latency is invalid")
	}
	return nil
}

func internalState(snapshot host.Snapshot, fresh bool) string {
	if !fresh {
		return StateUnknown
	}
	switch snapshot.Status.State {
	case host.StatusHealthy:
		return StateUp
	case host.StatusDegraded:
		return StateDegraded
	default:
		return StateUnknown
	}
}

func internalReason(snapshot host.Snapshot, fresh bool) string {
	if !fresh {
		if snapshot.Source.Reason != "" {
			return snapshot.Source.Reason
		}
		return "source_stale"
	}
	if len(snapshot.Status.Reasons) > 0 {
		return snapshot.Status.Reasons[0].Code
	}
	return "none"
}

func dnsState(snapshot service.Snapshot) string {
	states := make([]string, 0)
	for _, item := range snapshot.Services {
		for _, config := range item.Probes {
			if config.Type != "dns" {
				continue
			}
			if item.State == service.StateUnknown {
				states = append(states, StateUnknown)
				continue
			}
			for _, result := range item.History {
				if result.ProbeID == config.ID {
					states = append(states, normalizeState(result.State))
					break
				}
			}
		}
	}
	if len(states) == 0 {
		return StateUnknown
	}
	for _, state := range states {
		if state == StateDown {
			return StateDown
		}
	}
	for _, state := range states {
		if state == StateUnknown {
			return StateUnknown
		}
	}
	for _, state := range states {
		if state == StateDegraded {
			return StateDegraded
		}
	}
	return StateUp
}

func dnsReason(snapshot service.Snapshot) string {
	switch dnsState(snapshot) {
	case StateDown:
		return "dns_probe_failed"
	case StateDegraded:
		return "dns_probe_degraded"
	case StateUp:
		return "dns_probe_healthy"
	default:
		if dnsConfiguration(snapshot) == service.ConfigurationNotConfigured {
			return "not_configured"
		}
		for _, item := range snapshot.Services {
			for _, config := range item.Probes {
				if config.Type == "dns" && item.Reason != "" {
					return item.Reason
				}
			}
		}
		return "source_unavailable"
	}
}

func dnsConfiguration(snapshot service.Snapshot) string {
	for _, item := range snapshot.Services {
		for _, config := range item.Probes {
			if config.Type == "dns" {
				return service.ConfigurationConfigured
			}
		}
	}
	if snapshot.CapabilityState == service.CapabilityUnavailable || snapshot.ConfigurationState == service.ConfigurationUnknown {
		return service.ConfigurationUnknown
	}
	return service.ConfigurationNotConfigured
}

func dnsCapability(snapshot service.Snapshot) string {
	if snapshot.CapabilityState == service.CapabilityUnsupported {
		return service.CapabilityUnsupported
	}
	if snapshot.CapabilityState == service.CapabilityUnavailable {
		return service.CapabilityUnavailable
	}
	return service.CapabilityAvailable
}

func capabilityFromReason(reason string) string {
	if reason == "unsupported" {
		return service.CapabilityUnsupported
	}
	if reason == "source_unavailable" {
		return service.CapabilityUnavailable
	}
	return service.CapabilityAvailable
}

func serviceFreshness(snapshot service.Snapshot) string {
	for _, item := range snapshot.Services {
		if item.State != service.StateUnknown {
			return "fresh"
		}
	}
	return "unknown"
}

func certificatesFromServices(snapshot service.Snapshot, limit int) []Certificate {
	byID := make(map[string]Certificate)
	for _, item := range snapshot.Services {
		if item.Certificate != nil && item.Certificate.ID != "" {
			certificate := item.Certificate
			byID[certificate.ID] = Certificate{ID: certificate.ID, ServiceID: certificate.ServiceID, ObservedAt: certificate.ObservedAt.UTC(), ExpiresAt: certificate.ExpiresAt, Issuer: certificate.Issuer, Subject: certificate.Subject, HostnameValid: certificate.HostnameValid, VerificationState: certificate.VerificationState}
		}
		for _, result := range item.History {
			if result.Certificate == nil || result.Certificate.ID == "" {
				continue
			}
			certificate := result.Certificate
			byID[certificate.ID] = Certificate{ID: certificate.ID, ServiceID: certificate.ServiceID, ObservedAt: certificate.ObservedAt.UTC(), ExpiresAt: certificate.ExpiresAt, Issuer: certificate.Issuer, Subject: certificate.Subject, HostnameValid: certificate.HostnameValid, VerificationState: certificate.VerificationState}
		}
	}
	items := make([]Certificate, 0, len(byID))
	for _, item := range byID {
		items = append(items, item)
	}
	sort.SliceStable(items, func(i, j int) bool {
		if !items[i].ObservedAt.Equal(items[j].ObservedAt) {
			return items[i].ObservedAt.After(items[j].ObservedAt)
		}
		return items[i].ID < items[j].ID
	})
	if len(items) > limit {
		items = items[:limit]
	}
	return items
}

func aggregateFreshness(hostSnapshot host.Snapshot, serviceSnapshot service.Snapshot) string {
	if hostSnapshot.Source.Freshness == host.Fresh || serviceFreshness(serviceSnapshot) == "fresh" {
		return "fresh"
	}
	return "unknown"
}

func aggregateState(health []Health) string {
	for _, item := range health {
		if item.State == StateDown {
			return StateDown
		}
	}
	for _, item := range health {
		if item.State == StateDegraded {
			return StateDegraded
		}
	}
	for _, item := range health {
		if item.State == StateUnknown {
			return StateUnknown
		}
	}
	return StateUp
}

func normalizeState(value string) string {
	switch value {
	case StateUp, host.StatusHealthy:
		return StateUp
	case StateDegraded:
		return StateDegraded
	case StateDown:
		return StateDown
	default:
		return StateUnknown
	}
}

func boundedLatency(value *int) *int {
	if value == nil || *value < 0 {
		return nil
	}
	copy := *value
	return &copy
}

func timeValue(value, fallback time.Time) time.Time {
	if value.IsZero() {
		return fallback
	}
	return value.UTC()
}

func boundText(value string, max int) string {
	value = strings.TrimSpace(value)
	if len(value) > max {
		return value[:max]
	}
	return value
}

func minInt(left, right int) int {
	if left < right {
		return left
	}
	return right
}
