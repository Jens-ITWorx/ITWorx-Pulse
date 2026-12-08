package disk

import (
	"context"
	"errors"
	"math"
	"reflect"
	"sort"
	"strings"
	"time"
)

const ContractVersion = "v1"

const (
	StateOnline   = "online"
	StateMissing  = "missing"
	StateDisabled = "disabled"
	StateEmulated = "emulated"
	StateUnknown  = "unknown"
	Fresh         = "fresh"
	Stale         = "stale"
	Unavailable   = "unavailable"
)

type Limits struct {
	MaxDisks   int
	MaxHistory int
}

func (l Limits) withDefaults() Limits {
	if l.MaxDisks == 0 {
		l.MaxDisks = 150
	}
	if l.MaxHistory == 0 {
		l.MaxHistory = 256
	}
	return l
}
func (l Limits) Validate() error {
	if l.MaxDisks < 1 || l.MaxDisks > 512 || l.MaxHistory < 1 || l.MaxHistory > 512 {
		return errors.New("disk limits are outside safe bounds")
	}
	return nil
}

type Policy struct {
	FreshnessMaxAge            time.Duration
	SMARTFreshnessMaxAge       time.Duration
	WarningUtilizationPercent  float64
	CriticalUtilizationPercent float64
	Performance                PerformancePolicy
}

func (p Policy) withDefaults() Policy {
	if p.FreshnessMaxAge == 0 {
		p.FreshnessMaxAge = 60 * time.Second
	}
	if p.SMARTFreshnessMaxAge == 0 {
		p.SMARTFreshnessMaxAge = 24 * time.Hour

	}
	if p.WarningUtilizationPercent == 0 {
		p.WarningUtilizationPercent = 80
	}
	if p.CriticalUtilizationPercent == 0 {
		p.CriticalUtilizationPercent = 95
	}
	p.Performance = p.Performance.withDefaults()
	return p
}
func (p Policy) Validate() error {
	if p.FreshnessMaxAge <= 0 || p.FreshnessMaxAge > 24*time.Hour || p.SMARTFreshnessMaxAge <= 0 || p.SMARTFreshnessMaxAge > 30*24*time.Hour || p.WarningUtilizationPercent < 0 || p.WarningUtilizationPercent > 100 || p.CriticalUtilizationPercent < p.WarningUtilizationPercent || p.CriticalUtilizationPercent > 100 || p.Performance.Validate() != nil {
		return errors.New("disk policy is outside safe bounds")
	}
	return nil
}

type Source struct {
	ID                string    `json:"id"`
	Type              string    `json:"type"`
	CapabilityVersion string    `json:"capabilityVersion"`
	ObservedAt        time.Time `json:"observedAt"`
	ReceivedAt        time.Time `json:"receivedAt"`
	Freshness         string    `json:"freshness"`
	State             string    `json:"state"`
	Reason            string    `json:"reason,omitempty"`
}

type RawInodes struct {
	Total uint64 `json:"total"`
	Used  uint64 `json:"used"`
}
type Inodes struct {
	Total              uint64  `json:"total"`
	Used               uint64  `json:"used"`
	Free               uint64  `json:"free"`
	UtilizationPercent float64 `json:"utilizationPercent"`
}
type RawDisk struct {
	ID          string          `json:"id"`
	Name        string          `json:"name"`
	Role        string          `json:"role"`
	State       string          `json:"state"`
	Model       string          `json:"model,omitempty"`
	Serial      string          `json:"serial,omitempty"`
	Filesystem  string          `json:"filesystem,omitempty"`
	SizeBytes   uint64          `json:"sizeBytes"`
	UsedBytes   uint64          `json:"usedBytes"`
	Inodes      *RawInodes      `json:"inodes,omitempty"`
	SMART       *RawSMART       `json:"smart,omitempty"`
	Performance *RawPerformance `json:"performance,omitempty"`
	Temperature *RawTemperature `json:"temperature,omitempty"`
	Spin        *RawSpin        `json:"spin,omitempty"`
}
type Disk struct {
	ID                 string       `json:"id"`
	Name               string       `json:"name"`
	Role               string       `json:"role"`
	State              string       `json:"state"`
	Model              string       `json:"model,omitempty"`
	SerialDisplay      string       `json:"serialDisplay,omitempty"`
	Filesystem         string       `json:"filesystem,omitempty"`
	SizeBytes          uint64       `json:"sizeBytes"`
	UsedBytes          uint64       `json:"usedBytes"`
	FreeBytes          uint64       `json:"freeBytes"`
	UtilizationPercent float64      `json:"utilizationPercent"`
	CapacitySeverity   string       `json:"capacitySeverity"`
	ThermalSeverity    string       `json:"thermalSeverity"`
	Inodes             *Inodes      `json:"inodes,omitempty"`
	SMART              *SMART       `json:"smart,omitempty"`
	Performance        *Performance `json:"performance,omitempty"`
	Temperature        *Temperature `json:"temperature,omitempty"`
	Spin               *Spin        `json:"spin,omitempty"`
}
type RawMissingObservation struct {
	DiskID     string    `json:"diskId"`
	Name       string    `json:"name"`
	Role       string    `json:"role"`
	ObservedAt time.Time `json:"observedAt"`
	Reason     string    `json:"reason,omitempty"`
}
type MissingObservation struct {
	DiskID     string    `json:"diskId"`
	Name       string    `json:"name"`
	Role       string    `json:"role"`
	ObservedAt time.Time `json:"observedAt"`
	Reason     string    `json:"reason,omitempty"`
}

type RawSnapshot struct {
	Source         Source                  `json:"source"`
	Disks          []RawDisk               `json:"disks"`
	MissingHistory []RawMissingObservation `json:"missingHistory,omitempty"`
	ObservedAt     time.Time               `json:"observedAt"`
	ReceivedAt     time.Time               `json:"receivedAt"`
}
type Snapshot struct {
	ContractVersion string               `json:"contractVersion"`
	Source          Source               `json:"source"`
	Disks           []Disk               `json:"disks"`
	Total           int                  `json:"total"`
	MissingHistory  []MissingObservation `json:"missingHistory,omitempty"`
	ObservedAt      time.Time            `json:"observedAt"`
	ReceivedAt      time.Time            `json:"receivedAt"`
}
type Provider interface {
	Snapshot(context.Context) (Snapshot, error)
}
type RawProvider interface {
	Snapshot(context.Context) (RawSnapshot, error)
}
type Adapter struct {
	Source RawProvider
	Limits Limits
	Policy Policy
	Now    func() time.Time
}

func (a Adapter) Snapshot(ctx context.Context) (Snapshot, error) {
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if a.Source == nil {
		return UnknownSnapshot(time.Now().UTC(), "disks", "unraid", "source_unavailable"), nil
	}
	raw, err := a.Source.Snapshot(ctx)
	if err != nil {
		return Snapshot{}, err
	}
	now := time.Now().UTC()
	if a.Now != nil {
		now = a.Now()
	}
	return Normalize(raw, now, a.Limits, a.Policy)
}
func UnknownSnapshot(now time.Time, id, typ, reason string) Snapshot {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC()
	return Snapshot{ContractVersion: ContractVersion, Source: Source{ID: id, Type: typ, CapabilityVersion: ContractVersion, ReceivedAt: now, Freshness: Unavailable, State: StateUnknown, Reason: reason}, Disks: []Disk{}, MissingHistory: []MissingObservation{}, ObservedAt: now, ReceivedAt: now}
}

func Normalize(raw RawSnapshot, now time.Time, limits Limits, policy Policy) (Snapshot, error) {
	limits = limits.withDefaults()
	policy = policy.withDefaults()
	if err := limits.Validate(); err != nil {
		return Snapshot{}, err
	}
	if err := policy.Validate(); err != nil {
		return Snapshot{}, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if raw.ReceivedAt.IsZero() {
		raw.ReceivedAt = now
	}
	if raw.ObservedAt.IsZero() {
		raw.ObservedAt = raw.ReceivedAt
	}
	if raw.ObservedAt.After(now.Add(time.Minute)) {
		return Snapshot{}, errors.New("disk observation is materially in the future")
	}
	if len(raw.Disks) > limits.MaxDisks || len(raw.MissingHistory) > limits.MaxHistory {
		return Snapshot{}, errors.New("disk payload exceeds bounds")
	}
	disks := make([]Disk, 0, len(raw.Disks))
	seen := make(map[string]RawDisk, len(raw.Disks))
	for _, item := range raw.Disks {
		item.ID = canonicalIdentity(item.ID)
		if previous, ok := seen[item.ID]; ok {
			if reflect.DeepEqual(previous, item) {
				continue
			}
			return Snapshot{}, errors.New("conflicting duplicate disk identity")
		}
		seen[item.ID] = item
		normalized, err := normalizeDisk(item, now, policy)
		if err != nil {
			return Snapshot{}, err
		}
		disks = append(disks, normalized)
	}
	sort.Slice(disks, func(i, j int) bool {
		if disks[i].Role != disks[j].Role {
			return disks[i].Role < disks[j].Role
		}
		if disks[i].Name != disks[j].Name {
			return disks[i].Name < disks[j].Name
		}
		return disks[i].ID < disks[j].ID
	})
	missing := make([]MissingObservation, 0, len(raw.MissingHistory))
	for _, item := range raw.MissingHistory {
		if strings.TrimSpace(item.DiskID) == "" || len(item.DiskID) > 128 || len(item.Name) > 255 {
			return Snapshot{}, errors.New("missing disk history identity is invalid")
		}
		observed := item.ObservedAt
		if observed.IsZero() {
			observed = raw.ObservedAt
		}
		missing = append(missing, MissingObservation{DiskID: item.DiskID, Name: item.Name, Role: bounded(item.Role, "data"), ObservedAt: observed.UTC(), Reason: bounded(item.Reason, "missing")})
	}
	sort.Slice(missing, func(i, j int) bool {
		if !missing[i].ObservedAt.Equal(missing[j].ObservedAt) {
			return missing[i].ObservedAt.After(missing[j].ObservedAt)
		}
		return missing[i].DiskID < missing[j].DiskID
	})
	source := raw.Source
	if source.ID == "" {
		source.ID = "disks"
	}
	if source.Type == "" {
		source.Type = "unraid"
	}
	if source.CapabilityVersion == "" {
		source.CapabilityVersion = ContractVersion
	}
	source.ObservedAt = raw.ObservedAt.UTC()
	source.ReceivedAt = raw.ReceivedAt.UTC()
	source.Freshness = Fresh
	source.State = "healthy"
	if now.Sub(raw.ObservedAt) > policy.FreshnessMaxAge {
		source.Freshness = Stale
		source.State = StateUnknown
		source.Reason = "stale_source"
	}
	result := Snapshot{ContractVersion: ContractVersion, Source: source, Disks: disks, Total: len(disks), MissingHistory: missing, ObservedAt: raw.ObservedAt.UTC(), ReceivedAt: raw.ReceivedAt.UTC()}
	if source.State == StateUnknown {
		result.Source.State = StateUnknown
		for i := range result.Disks {
			result.Disks[i].State = StateUnknown
			result.Disks[i].CapacitySeverity = StateUnknown
			result.Disks[i].ThermalSeverity = StateUnknown
			if result.Disks[i].Temperature != nil {
				result.Disks[i].Temperature.Status = StateUnknown
			}
		}
	}
	return result, nil
}

func normalizeDisk(item RawDisk, now time.Time, policy Policy) (Disk, error) {
	if strings.TrimSpace(item.ID) == "" || strings.TrimSpace(item.Name) == "" || len(item.ID) > 128 || len(item.Name) > 255 {
		return Disk{}, errors.New("disk identity is invalid")
	}
	if item.UsedBytes > item.SizeBytes {
		return Disk{}, errors.New("disk used bytes exceed capacity")
	}
	state := bounded(item.State, StateUnknown)
	utilization := percent(item.UsedBytes, item.SizeBytes)
	result := Disk{ID: canonicalIdentity(item.ID), Name: item.Name, Role: bounded(item.Role, "data"), State: state, Model: bounded(item.Model, ""), SerialDisplay: maskSerial(item.Serial), Filesystem: bounded(item.Filesystem, ""), SizeBytes: item.SizeBytes, UsedBytes: item.UsedBytes, FreeBytes: item.SizeBytes - item.UsedBytes, UtilizationPercent: utilization, CapacitySeverity: capacitySeverity(utilization, item.SizeBytes, policy.WarningUtilizationPercent, policy.CriticalUtilizationPercent), ThermalSeverity: StateUnknown}
	if item.Inodes != nil {
		if item.Inodes.Used > item.Inodes.Total {
			return Disk{}, errors.New("disk used inodes exceed total")
		}
		result.Inodes = &Inodes{Total: item.Inodes.Total, Used: item.Inodes.Used, Free: item.Inodes.Total - item.Inodes.Used, UtilizationPercent: percent(item.Inodes.Used, item.Inodes.Total)}
	}
	smart, err := normalizeSMART(item.SMART, now, policy)
	if err != nil {
		return Disk{}, err
	}
	result.SMART = smart
	performance, err := normalizePerformance(item.Performance, now, policy.Performance)
	if err != nil {
		return Disk{}, err
	}
	result.Performance = performance
	temperature, err := normalizeTemperature(item.Temperature, now, policy.Performance)
	if err != nil {
		return Disk{}, err
	}
	result.Temperature = temperature
	if temperature != nil {
		result.ThermalSeverity = temperature.Status
	}
	spin, err := normalizeSpin(item.Spin)
	if err != nil {
		return Disk{}, err
	}
	result.Spin = spin
	return result, nil
}
func canonicalIdentity(value string) string { return strings.ToLower(strings.TrimSpace(value)) }
func capacitySeverity(utilization float64, total uint64, warning, critical float64) string {
	if total == 0 {
		return StateUnknown
	}
	if utilization >= critical {
		return "critical"
	}
	if utilization >= warning {
		return "attention"
	}
	return "normal"
}
func percent(used, total uint64) float64 {
	if total == 0 {
		return 0
	}
	value := float64(used) / float64(total) * 100
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return 0
	}
	return value
}
func maskSerial(serial string) string {
	serial = strings.TrimSpace(serial)
	if serial == "" {
		return "niet beschikbaar"
	}
	if len(serial) <= 4 {
		return "verborgen"
	}
	return "••••" + serial[len(serial)-4:]
}
func bounded(value, fallback string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback
	}
	if len(value) > 128 {
		return value[:128]
	}
	return value
}

func DiskByID(snapshot Snapshot, id string) (Disk, bool) {
	for _, item := range snapshot.Disks {
		if item.ID == id {
			return item, true
		}
	}
	return Disk{}, false
}
