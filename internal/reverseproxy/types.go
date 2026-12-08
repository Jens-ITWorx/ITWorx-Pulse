package reverseproxy

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/itworx/pulse/internal/datasource"
)

const ContractVersion = "v1"

const (
	StateEnabled  = "enabled"
	StateDisabled = "disabled"
	StateUnknown  = "unknown"
	Fresh         = "fresh"
	Unavailable   = "unavailable"
)

type Limits struct {
	MaxRoutes      int
	MaxHostnames   int
	MaxDescription int
}

func (l Limits) withDefaults() Limits {
	if l.MaxRoutes == 0 {
		l.MaxRoutes = 150
	}
	if l.MaxHostnames == 0 {
		l.MaxHostnames = 8
	}
	if l.MaxDescription == 0 {
		l.MaxDescription = 256
	}
	return l
}

func (l Limits) Validate() error {
	if l.MaxRoutes < 1 || l.MaxRoutes > 1000 || l.MaxHostnames < 1 || l.MaxHostnames > 32 || l.MaxDescription < 1 || l.MaxDescription > 1000 {
		return errors.New("reverse proxy limits are outside safe bounds")
	}
	return nil
}

type Source struct {
	ID                string                   `json:"id"`
	Type              string                   `json:"type"`
	CapabilityVersion string                   `json:"capabilityVersion"`
	ObservedAt        time.Time                `json:"observedAt"`
	ReceivedAt        time.Time                `json:"receivedAt"`
	Freshness         string                   `json:"freshness"`
	State             string                   `json:"state"`
	Reason            string                   `json:"reason,omitempty"`
	Capabilities      datasource.CapabilitySet `json:"capabilities"`
}

type RawRoute struct {
	ID              string
	SourceID        string
	Hostname        string
	Scheme          string
	Port            int
	TargetServiceID string
	TargetHost      string
	Enabled         bool
	Description     string
	ObservedAt      time.Time
}

type Route struct {
	ID              string    `json:"id"`
	SourceID        string    `json:"sourceId"`
	Hostname        string    `json:"hostname"`
	Scheme          string    `json:"scheme"`
	Port            int       `json:"port,omitempty"`
	URL             string    `json:"url"`
	TargetServiceID string    `json:"targetServiceId,omitempty"`
	TargetHost      string    `json:"targetHost,omitempty"`
	Enabled         bool      `json:"enabled"`
	Description     string    `json:"description,omitempty"`
	ObservedAt      time.Time `json:"observedAt"`
	Overridden      bool      `json:"overridden"`
	OverrideSource  string    `json:"overrideSource,omitempty"`
}

type Override struct {
	Hostname        string
	TargetServiceID string
	UserID          string
	Confirmed       bool
}

type Snapshot struct {
	ContractVersion string    `json:"contractVersion"`
	Source          Source    `json:"source"`
	ObservedAt      time.Time `json:"observedAt"`
	Routes          []Route   `json:"routes"`
	Total           int       `json:"total"`
}

type Provider interface {
	Snapshot(context.Context) (Snapshot, error)
}

type ReadOnlyClient interface {
	ListRoutes(context.Context) ([]RawRoute, error)
}

type Connector struct {
	Enabled       bool
	SourceID      string
	SourceType    string
	EndpointURL   string
	CredentialRef string
	Client        ReadOnlyClient
	Overrides     []Override
	Limits        Limits
	Now           func() time.Time
}

func (c Connector) Snapshot(ctx context.Context) (Snapshot, error) {
	if ctx == nil {
		return Snapshot{}, errors.New("reverse proxy context is nil")
	}
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	now := c.now()
	if !c.Enabled {
		return DisabledSnapshot(now, c.sourceID(), c.sourceType(), "connector_disabled"), nil
	}
	if c.Client == nil {
		return UnknownSnapshot(now, c.sourceID(), c.sourceType(), "connector_client_unavailable"), nil
	}
	routes, err := c.Client.ListRoutes(ctx)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return Snapshot{}, err
		}
		return UnknownSnapshot(now, c.sourceID(), c.sourceType(), "connector_unavailable"), nil
	}
	return BuildSnapshot(now, Source{ID: c.sourceID(), Type: c.sourceType(), State: StateEnabled, Freshness: Fresh, ObservedAt: now, ReceivedAt: now}, routes, c.Overrides, c.Limits)
}

func (c Connector) Capabilities(ctx context.Context) (datasource.CapabilitySet, error) {
	if ctx == nil {
		return nil, errors.New("reverse proxy context is nil")
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	state := datasource.CapabilityDisabled
	reason := "connector_disabled"
	if c.Enabled {
		state = datasource.CapabilityUnavailable
		reason = "connector_client_unavailable"
		if c.Client != nil {
			state = datasource.CapabilityEnabled
			reason = ""
		}
	}
	return datasource.CapabilitySet{{ID: "reverse_proxy.routes", Version: ContractVersion, State: state, Description: "Read-only reverse-proxy host to service mapping.", ReasonCode: reason, ObservedAt: c.now()}}, nil
}

type DisabledProvider struct {
	SourceID   string
	SourceType string
	Reason     string
	Now        func() time.Time
}

func (p DisabledProvider) Snapshot(ctx context.Context) (Snapshot, error) {
	if ctx == nil {
		return Snapshot{}, errors.New("reverse proxy context is nil")
	}
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	reason := p.Reason
	if strings.TrimSpace(reason) == "" {
		reason = "connector_disabled"
	}
	now := time.Now().UTC()
	if p.Now != nil {
		now = p.Now().UTC()
	}
	return DisabledSnapshot(now, p.sourceID(), p.sourceType(), reason), nil
}

func BuildSnapshot(now time.Time, source Source, raw []RawRoute, overrides []Override, limits Limits) (Snapshot, error) {
	limits = limits.withDefaults()
	if err := limits.Validate(); err != nil {
		return Snapshot{}, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC()
	if strings.TrimSpace(source.ID) == "" || len(source.ID) > 120 {
		return Snapshot{}, errors.New("reverse proxy source id is required and bounded")
	}
	if strings.TrimSpace(source.Type) == "" || len(source.Type) > 64 {
		return Snapshot{}, errors.New("reverse proxy source type is required and bounded")
	}
	if len(raw) > limits.MaxRoutes {
		return Snapshot{}, errors.New("reverse proxy route count exceeds bounds")
	}
	if source.CapabilityVersion == "" {
		source.CapabilityVersion = ContractVersion
	}
	if source.ReceivedAt.IsZero() {
		source.ReceivedAt = now
	}
	if source.ObservedAt.IsZero() {
		source.ObservedAt = source.ReceivedAt
	}
	source.ObservedAt, source.ReceivedAt = source.ObservedAt.UTC(), source.ReceivedAt.UTC()
	source.Capabilities = capabilitySet(source.State, source.Reason, source.ObservedAt)
	overrideByHost, err := normalizeOverrides(overrides)
	if err != nil {
		return Snapshot{}, err
	}
	routes := make([]Route, 0, len(raw))
	seenIDs := make(map[string]struct{}, len(raw))
	seenHosts := make(map[string]int, len(raw))
	for _, item := range raw {
		route, err := normalizeRoute(item, source.ID, limits)
		if err != nil {
			return Snapshot{}, err
		}
		if _, exists := seenIDs[route.ID]; exists {
			return Snapshot{}, fmt.Errorf("duplicate reverse proxy route %q", route.ID)
		}
		seenIDs[route.ID] = struct{}{}
		if previous, exists := seenHosts[route.Hostname]; exists {
			if routes[previous].TargetServiceID != route.TargetServiceID {
				override, confirmed := overrideByHost[route.Hostname]
				if !confirmed || override.TargetServiceID == "" {
					return Snapshot{}, fmt.Errorf("reverse proxy host conflict for %q requires confirmed override", route.Hostname)
				}
				if err := applyOverride(&routes[previous], override); err != nil {
					return Snapshot{}, err
				}
				continue
			}
			return Snapshot{}, fmt.Errorf("duplicate reverse proxy hostname %q", route.Hostname)
		}
		if override, ok := overrideByHost[route.Hostname]; ok {
			if err := applyOverride(&route, override); err != nil {
				return Snapshot{}, err
			}
		}
		seenHosts[route.Hostname] = len(routes)
		routes = append(routes, route)
	}
	sort.SliceStable(routes, func(i, j int) bool {
		if routes[i].Hostname != routes[j].Hostname {
			return routes[i].Hostname < routes[j].Hostname
		}
		return routes[i].ID < routes[j].ID
	})
	return Snapshot{ContractVersion: ContractVersion, Source: source, ObservedAt: source.ObservedAt, Routes: routes, Total: len(routes)}, nil
}

func DisabledSnapshot(now time.Time, sourceID, sourceType, reason string) Snapshot {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return Snapshot{ContractVersion: ContractVersion, Source: Source{ID: bound(sourceID, 120), Type: bound(sourceType, 64), CapabilityVersion: ContractVersion, ObservedAt: now.UTC(), ReceivedAt: now.UTC(), Freshness: Unavailable, State: StateDisabled, Reason: bound(reason, 128), Capabilities: capabilitySet(StateDisabled, reason, now)}, ObservedAt: now.UTC(), Routes: []Route{}, Total: 0}
}

func UnknownSnapshot(now time.Time, sourceID, sourceType, reason string) Snapshot {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return Snapshot{ContractVersion: ContractVersion, Source: Source{ID: bound(sourceID, 120), Type: bound(sourceType, 64), CapabilityVersion: ContractVersion, ObservedAt: now.UTC(), ReceivedAt: now.UTC(), Freshness: Unavailable, State: StateUnknown, Reason: bound(reason, 128), Capabilities: capabilitySet(StateUnknown, reason, now)}, ObservedAt: now.UTC(), Routes: []Route{}, Total: 0}
}

func normalizeRoute(raw RawRoute, fallbackSource string, limits Limits) (Route, error) {
	id := strings.TrimSpace(raw.ID)
	if id == "" || len(id) > 128 {
		return Route{}, errors.New("reverse proxy route id is required and bounded")
	}
	sourceID := strings.TrimSpace(raw.SourceID)
	if sourceID == "" {
		sourceID = fallbackSource
	}
	hostname, err := normalizeHostname(raw.Hostname)
	if err != nil {
		return Route{}, err
	}
	scheme := strings.ToLower(strings.TrimSpace(raw.Scheme))
	if scheme != "http" && scheme != "https" {
		return Route{}, errors.New("reverse proxy route scheme must be http or https")
	}
	if raw.Port < 0 || raw.Port > 65535 {
		return Route{}, errors.New("reverse proxy route port is invalid")
	}
	targetHost := strings.TrimSpace(raw.TargetHost)
	if len(targetHost) > 253 || strings.ContainsAny(targetHost, "/@?#") {
		return Route{}, errors.New("reverse proxy target host is invalid")
	}
	if targetHost != "" && net.ParseIP(targetHost) == nil {
		if _, err := normalizeHostname(targetHost); err != nil {
			return Route{}, errors.New("reverse proxy target host is invalid")
		}
	}
	description := strings.TrimSpace(raw.Description)
	if len(description) > limits.MaxDescription {
		description = description[:limits.MaxDescription]
	}
	observedAt := raw.ObservedAt.UTC()
	if observedAt.IsZero() {
		observedAt = time.Now().UTC()
	}
	return Route{ID: id, SourceID: bound(sourceID, 120), Hostname: hostname, Scheme: scheme, Port: raw.Port, URL: routeURL(scheme, hostname, raw.Port), TargetServiceID: bound(strings.TrimSpace(raw.TargetServiceID), 128), TargetHost: targetHost, Enabled: raw.Enabled, Description: description, ObservedAt: observedAt}, nil
}

func normalizeOverrides(overrides []Override) (map[string]Override, error) {
	byHost := make(map[string]Override, len(overrides))
	for _, override := range overrides {
		hostname, err := normalizeHostname(override.Hostname)
		if err != nil {
			return nil, err
		}
		if !override.Confirmed || strings.TrimSpace(override.TargetServiceID) == "" || strings.TrimSpace(override.UserID) == "" {
			return nil, fmt.Errorf("reverse proxy override for %q is not user-confirmed", hostname)
		}
		if _, exists := byHost[hostname]; exists {
			return nil, fmt.Errorf("duplicate reverse proxy override for %q", hostname)
		}
		override.Hostname, override.TargetServiceID, override.UserID = hostname, strings.TrimSpace(override.TargetServiceID), strings.TrimSpace(override.UserID)
		byHost[hostname] = override
	}
	return byHost, nil
}

func applyOverride(route *Route, override Override) error {
	if route == nil || !override.Confirmed || override.TargetServiceID == "" || override.UserID == "" {
		return errors.New("reverse proxy override is not user-confirmed")
	}
	route.TargetServiceID = override.TargetServiceID
	route.Overridden = true
	route.OverrideSource = "user:" + bound(override.UserID, 120)
	return nil
}

func normalizeHostname(value string) (string, error) {
	value = strings.ToLower(strings.TrimSuffix(strings.TrimSpace(value), "."))
	if value == "" || len(value) > 253 || strings.ContainsAny(value, "/@?#: ") {
		return "", errors.New("reverse proxy hostname is invalid")
	}
	value = strings.TrimPrefix(value, "*.")
	if value == "" {
		return "", errors.New("reverse proxy hostname is invalid")
	}
	for _, label := range strings.Split(value, ".") {
		if label == "" || len(label) > 63 || strings.HasPrefix(label, "-") || strings.HasSuffix(label, "-") {
			return "", errors.New("reverse proxy hostname is invalid")
		}
		for _, character := range label {
			if (character < 'a' || character > 'z') && (character < '0' || character > '9') && character != '-' {
				return "", errors.New("reverse proxy hostname is invalid")
			}
		}
	}
	return value, nil
}

func routeURL(scheme, hostname string, port int) string {
	host := hostname
	if port > 0 && (scheme != "http" || port != 80) && (scheme != "https" || port != 443) {
		host = net.JoinHostPort(hostname, fmt.Sprintf("%d", port))
	}
	parsed := url.URL{Scheme: scheme, Host: host}
	return parsed.String()
}

func capabilitySet(state, reason string, observedAt time.Time) datasource.CapabilitySet {
	capabilityState := datasource.CapabilityUnavailable
	switch state {
	case StateEnabled:
		capabilityState = datasource.CapabilityEnabled
	case StateDisabled:
		capabilityState = datasource.CapabilityDisabled
	}
	return datasource.CapabilitySet{{ID: "reverse_proxy.routes", Version: ContractVersion, State: capabilityState, Description: "Read-only reverse-proxy host to service mapping.", ReasonCode: bound(reason, 80), ObservedAt: observedAt.UTC()}}
}

func (c Connector) now() time.Time {
	if c.Now != nil {
		return c.Now().UTC()
	}
	return time.Now().UTC()
}
func (c Connector) sourceID() string {
	if strings.TrimSpace(c.SourceID) != "" {
		return bound(c.SourceID, 120)
	}
	return "reverse-proxy"
}
func (c Connector) sourceType() string {
	if strings.TrimSpace(c.SourceType) != "" {
		return bound(c.SourceType, 64)
	}
	return "reverse_proxy"
}
func (p DisabledProvider) sourceID() string {
	if strings.TrimSpace(p.SourceID) != "" {
		return bound(p.SourceID, 120)
	}
	return "reverse-proxy"
}
func (p DisabledProvider) sourceType() string {
	if strings.TrimSpace(p.SourceType) != "" {
		return bound(p.SourceType, 64)
	}
	return "reverse_proxy"
}
func bound(value string, max int) string {
	value = strings.TrimSpace(value)
	if len(value) > max {
		return value[:max]
	}
	return value
}
