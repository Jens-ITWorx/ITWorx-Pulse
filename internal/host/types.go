package host

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

const ContractVersion = "v1"

const (
	StatusHealthy  = "healthy"
	StatusDegraded = "degraded"
	StatusUnknown  = "unknown"
	Fresh          = "fresh"
	Stale          = "stale"
	Unavailable    = "unavailable"
)

type Limits struct {
	MaxCores       int
	MaxFilesystems int
	MaxInterfaces  int
	MaxWarnings    int
}

func (l Limits) withDefaults() Limits {
	if l.MaxCores == 0 {
		l.MaxCores = 256
	}
	if l.MaxFilesystems == 0 {
		l.MaxFilesystems = 256
	}
	if l.MaxInterfaces == 0 {
		l.MaxInterfaces = 128
	}
	if l.MaxWarnings == 0 {
		l.MaxWarnings = 20
	}
	return l
}

func (l Limits) Validate() error {
	if l.MaxCores < 1 || l.MaxCores > 512 || l.MaxFilesystems < 1 || l.MaxFilesystems > 512 || l.MaxInterfaces < 1 || l.MaxInterfaces > 256 || l.MaxWarnings < 1 || l.MaxWarnings > 100 {
		return errors.New("host limits are outside safe bounds")
	}
	return nil
}

type Policy struct {
	FreshnessMaxAge       time.Duration
	HighLoadPerCore       float64
	SaturationLoadPerCore float64
	HighMemoryPercent     float64
}

func (p Policy) withDefaults() Policy {
	if p.FreshnessMaxAge == 0 {
		p.FreshnessMaxAge = 30 * time.Second
	}
	if p.HighLoadPerCore == 0 {
		p.HighLoadPerCore = 1
	}
	if p.SaturationLoadPerCore == 0 {
		p.SaturationLoadPerCore = 2
	}
	if p.HighMemoryPercent == 0 {
		p.HighMemoryPercent = 92
	}
	return p
}

func (p Policy) Validate() error {
	if p.FreshnessMaxAge <= 0 || p.FreshnessMaxAge > 24*time.Hour || p.HighLoadPerCore <= 0 || p.SaturationLoadPerCore < p.HighLoadPerCore || p.HighMemoryPercent <= 0 || p.HighMemoryPercent > 100 {
		return errors.New("host policy is outside safe bounds")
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

type HostIdentity struct {
	Name    string `json:"name"`
	Version string `json:"version,omitempty"`
	Kernel  string `json:"kernel,omitempty"`
	Arch    string `json:"architecture,omitempty"`
}

type RawCPU struct {
	TotalPercent  *float64  `json:"totalPercent,omitempty"`
	PerCore       []float64 `json:"perCore,omitempty"`
	IOWaitPercent *float64  `json:"iowaitPercent,omitempty"`
}

type CPU struct {
	TotalPercent  *float64  `json:"totalPercent,omitempty"`
	PerCore       []float64 `json:"perCore,omitempty"`
	IOWaitPercent *float64  `json:"iowaitPercent,omitempty"`
}

type RawLoad struct{ One, Five, Fifteen float64 }
type Load struct {
	One, Five, Fifteen float64 `json:"-"`
}

func (l Load) MarshalJSON() ([]byte, error) {
	return []byte(fmt.Sprintf(`{"one":%s,"five":%s,"fifteen":%s}`, formatNumber(l.One), formatNumber(l.Five), formatNumber(l.Fifteen))), nil
}

type RawMemory struct {
	TotalBytes     uint64  `json:"totalBytes"`
	AvailableBytes uint64  `json:"availableBytes"`
	UsedBytes      *uint64 `json:"usedBytes,omitempty"`
	SwapTotalBytes uint64  `json:"swapTotalBytes,omitempty"`
	SwapUsedBytes  uint64  `json:"swapUsedBytes,omitempty"`
}

type Memory struct {
	TotalBytes             uint64  `json:"totalBytes"`
	AvailableBytes         uint64  `json:"availableBytes"`
	UsedBytes              uint64  `json:"usedBytes"`
	UtilizationPercent     float64 `json:"utilizationPercent"`
	SwapTotalBytes         uint64  `json:"swapTotalBytes"`
	SwapUsedBytes          uint64  `json:"swapUsedBytes"`
	SwapUtilizationPercent float64 `json:"swapUtilizationPercent"`
}

type RawFilesystem struct {
	Mount         string     `json:"mount"`
	Filesystem    string     `json:"filesystem,omitempty"`
	CapacityBytes uint64     `json:"capacityBytes"`
	UsedBytes     uint64     `json:"usedBytes"`
	Inodes        *RawInodes `json:"inodes,omitempty"`
}
type RawInodes struct{ Total, Used uint64 }
type Filesystem struct {
	Mount              string  `json:"mount"`
	Filesystem         string  `json:"filesystem,omitempty"`
	CapacityBytes      uint64  `json:"capacityBytes"`
	UsedBytes          uint64  `json:"usedBytes"`
	UtilizationPercent float64 `json:"utilizationPercent"`
	Inodes             *Inodes `json:"inodes,omitempty"`
}
type Inodes struct {
	Total uint64 `json:"total"`
	Used  uint64 `json:"used"`
}

type RawNetworkInterface struct {
	Name     string `json:"name"`
	State    string `json:"state,omitempty"`
	RxBytes  uint64 `json:"rxBytes"`
	TxBytes  uint64 `json:"txBytes"`
	RxErrors uint64 `json:"rxErrors"`
	TxErrors uint64 `json:"txErrors"`
	RxDrops  uint64 `json:"rxDrops"`
	TxDrops  uint64 `json:"txDrops"`
}
type NetworkInterface struct {
	Name     string `json:"name"`
	State    string `json:"state,omitempty"`
	RxBytes  uint64 `json:"rxBytes"`
	TxBytes  uint64 `json:"txBytes"`
	RxErrors uint64 `json:"rxErrors"`
	TxErrors uint64 `json:"txErrors"`
	RxDrops  uint64 `json:"rxDrops"`
	TxDrops  uint64 `json:"txDrops"`
}
type RawTime struct {
	Synchronized  bool
	OffsetSeconds float64
	Stratum       int
}
type TimeHealth struct {
	Synchronized  bool    `json:"synchronized"`
	OffsetSeconds float64 `json:"offsetSeconds"`
	Stratum       int     `json:"stratum,omitempty"`
	State         string  `json:"state"`
}

type RawSnapshot struct {
	Source        Source                `json:"source"`
	Identity      HostIdentity          `json:"identity"`
	UptimeSeconds float64               `json:"uptimeSeconds"`
	BootTime      *time.Time            `json:"bootTime,omitempty"`
	CPU           RawCPU                `json:"cpu"`
	Load          RawLoad               `json:"load"`
	Memory        RawMemory             `json:"memory"`
	Filesystems   []RawFilesystem       `json:"filesystems"`
	Network       []RawNetworkInterface `json:"network"`
	Time          RawTime               `json:"time"`
	Hardware      RawHardware           `json:"hardware"`
	ObservedAt    time.Time             `json:"observedAt"`
	ReceivedAt    time.Time             `json:"receivedAt"`
	Warnings      []string              `json:"warnings,omitempty"`
}

type StatusReason struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}
type Status struct {
	State   string         `json:"state"`
	Reasons []StatusReason `json:"reasons,omitempty"`
}

type Snapshot struct {
	ContractVersion string             `json:"contractVersion"`
	Source          Source             `json:"source"`
	Identity        HostIdentity       `json:"identity"`
	UptimeSeconds   float64            `json:"uptimeSeconds"`
	BootTime        *time.Time         `json:"bootTime,omitempty"`
	CPU             CPU                `json:"cpu"`
	Load            Load               `json:"load"`
	Memory          Memory             `json:"memory"`
	Filesystems     []Filesystem       `json:"filesystems"`
	Network         []NetworkInterface `json:"network"`
	Time            TimeHealth         `json:"time"`
	Hardware        HardwareSnapshot   `json:"hardware"`
	Status          Status             `json:"status"`
	ObservedAt      time.Time          `json:"observedAt"`
	ReceivedAt      time.Time          `json:"receivedAt"`
	Warnings        []string           `json:"warnings,omitempty"`
}

type Provider interface {
	Snapshot(context.Context) (Snapshot, error)
}

type UnknownProvider struct {
	SourceID, SourceType, Reason string
	Policy                       Policy
}

func (p UnknownProvider) Snapshot(ctx context.Context) (Snapshot, error) {
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	now := time.Now().UTC()
	return UnknownSnapshot(now, p.SourceID, p.SourceType, p.Reason), nil
}

func UnknownSnapshot(now time.Time, sourceID, sourceType, reason string) Snapshot {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if reason == "" {
		reason = "source_unavailable"
	}
	snapshot := Snapshot{ContractVersion: ContractVersion, Source: Source{ID: sourceID, Type: sourceType, CapabilityVersion: ContractVersion, ReceivedAt: now, Freshness: Unavailable, State: StatusUnknown, Reason: reason}, Status: Status{State: StatusUnknown, Reasons: []StatusReason{{Code: reason, Message: "De hosttelemetrie is niet beschikbaar."}}}, ReceivedAt: now}
	snapshot.Hardware = DisabledHardware()
	return snapshot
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
		return Snapshot{}, errors.New("host observation is materially in the future")
	}
	if strings.TrimSpace(raw.Identity.Name) == "" || len(raw.Identity.Name) > 255 {
		return Snapshot{}, errors.New("host identity name is required and bounded")
	}
	if raw.UptimeSeconds < 0 || raw.UptimeSeconds > 100*365*24*60*60 || math.IsNaN(raw.UptimeSeconds) || math.IsInf(raw.UptimeSeconds, 0) {
		return Snapshot{}, errors.New("host uptime is outside bounds")
	}
	if len(raw.CPU.PerCore) > limits.MaxCores || len(raw.Filesystems) > limits.MaxFilesystems || len(raw.Network) > limits.MaxInterfaces || len(raw.Warnings) > limits.MaxWarnings {
		return Snapshot{}, errors.New("host collection exceeds bounds")
	}
	for _, value := range append(append([]float64{}, raw.CPU.PerCore...), raw.CPU.IOWaitPercentValue()) {
		if err := percent(value); err != nil {
			return Snapshot{}, err
		}
	}
	if raw.CPU.TotalPercent != nil {
		if err := percent(*raw.CPU.TotalPercent); err != nil {
			return Snapshot{}, err
		}
	}
	if raw.Memory.TotalBytes == 0 || raw.Memory.AvailableBytes > raw.Memory.TotalBytes {
		return Snapshot{}, errors.New("host memory totals are invalid")
	}
	if raw.Memory.UsedBytes != nil && *raw.Memory.UsedBytes > raw.Memory.TotalBytes {
		return Snapshot{}, errors.New("host memory used bytes are invalid")
	}
	if raw.Memory.SwapUsedBytes > raw.Memory.SwapTotalBytes && raw.Memory.SwapTotalBytes > 0 {
		return Snapshot{}, errors.New("host swap values are invalid")
	}
	for _, value := range []float64{raw.Load.One, raw.Load.Five, raw.Load.Fifteen, raw.Time.OffsetSeconds} {
		if value < 0 || math.IsNaN(value) || math.IsInf(value, 0) {
			return Snapshot{}, errors.New("host load or time values are invalid")
		}
	}
	filesystems := make([]Filesystem, 0, len(raw.Filesystems))
	for _, fs := range raw.Filesystems {
		if strings.TrimSpace(fs.Mount) == "" || len(fs.Mount) > 512 || fs.CapacityBytes == 0 || fs.UsedBytes > fs.CapacityBytes {
			return Snapshot{}, errors.New("host filesystem values are invalid")
		}
		item := Filesystem{Mount: fs.Mount, Filesystem: fs.Filesystem, CapacityBytes: fs.CapacityBytes, UsedBytes: fs.UsedBytes, UtilizationPercent: ratioPercent(fs.UsedBytes, fs.CapacityBytes)}
		if fs.Inodes != nil {
			if fs.Inodes.Total == 0 || fs.Inodes.Used > fs.Inodes.Total {
				return Snapshot{}, errors.New("host inode values are invalid")
			}
			item.Inodes = &Inodes{Total: fs.Inodes.Total, Used: fs.Inodes.Used}
		}
		filesystems = append(filesystems, item)
	}
	sort.Slice(filesystems, func(i, j int) bool { return filesystems[i].Mount < filesystems[j].Mount })
	network := make([]NetworkInterface, 0, len(raw.Network))
	for _, iface := range raw.Network {
		if strings.TrimSpace(iface.Name) == "" || len(iface.Name) > 128 {
			return Snapshot{}, errors.New("host network interface name is invalid")
		}
		network = append(network, NetworkInterface{Name: iface.Name, State: iface.State, RxBytes: iface.RxBytes, TxBytes: iface.TxBytes, RxErrors: iface.RxErrors, TxErrors: iface.TxErrors, RxDrops: iface.RxDrops, TxDrops: iface.TxDrops})
	}
	sort.Slice(network, func(i, j int) bool { return network[i].Name < network[j].Name })
	warnings := append([]string(nil), raw.Warnings...)
	sort.Strings(warnings)
	source := raw.Source
	source.ObservedAt = raw.ObservedAt.UTC()
	source.ReceivedAt = raw.ReceivedAt.UTC()
	source.Freshness = Fresh
	source.State = StatusHealthy
	if now.Sub(raw.ObservedAt) > policy.FreshnessMaxAge {
		source.Freshness = Stale
		source.State = StatusUnknown
		source.Reason = "stale_source"
	}
	if source.ID == "" {
		source.ID = "host"
	}
	if source.Type == "" {
		source.Type = "agent"
	}
	if source.CapabilityVersion == "" {
		source.CapabilityVersion = ContractVersion
	}
	hardware, err := NormalizeHardware(raw.Hardware, source.ID, HardwareLimits{}, ThermalPolicy{})
	if err != nil {
		return Snapshot{}, err
	}
	var used uint64
	if raw.Memory.UsedBytes != nil {
		used = *raw.Memory.UsedBytes
	} else {
		used = raw.Memory.TotalBytes - raw.Memory.AvailableBytes
	}
	memory := Memory{TotalBytes: raw.Memory.TotalBytes, AvailableBytes: raw.Memory.AvailableBytes, UsedBytes: used, UtilizationPercent: ratioPercent(used, raw.Memory.TotalBytes), SwapTotalBytes: raw.Memory.SwapTotalBytes, SwapUsedBytes: raw.Memory.SwapUsedBytes}
	if raw.Memory.SwapTotalBytes > 0 {
		memory.SwapUtilizationPercent = ratioPercent(raw.Memory.SwapUsedBytes, raw.Memory.SwapTotalBytes)
	}
	cpu := CPU{TotalPercent: cloneFloat(raw.CPU.TotalPercent), PerCore: append([]float64(nil), raw.CPU.PerCore...), IOWaitPercent: cloneFloat(raw.CPU.IOWaitPercent)}
	snapshot := Snapshot{ContractVersion: ContractVersion, Source: source, Identity: raw.Identity, UptimeSeconds: raw.UptimeSeconds, BootTime: utcPtr(raw.BootTime), CPU: cpu, Load: Load{One: raw.Load.One, Five: raw.Load.Five, Fifteen: raw.Load.Fifteen}, Memory: memory, Filesystems: filesystems, Network: network, Time: TimeHealth{Synchronized: raw.Time.Synchronized, OffsetSeconds: raw.Time.OffsetSeconds, Stratum: raw.Time.Stratum, State: timeState(raw.Time.Synchronized, source.Freshness)}, ObservedAt: raw.ObservedAt.UTC(), ReceivedAt: raw.ReceivedAt.UTC(), Warnings: warnings}
	snapshot.Hardware = hardware
	snapshot.Status = EvaluateStatus(snapshot, now, policy)
	return snapshot, nil
}

func EvaluateStatus(snapshot Snapshot, now time.Time, policy Policy) Status {
	policy = policy.withDefaults()
	result := Status{State: StatusHealthy}
	if snapshot.Source.Freshness != Fresh || snapshot.Source.State == StatusUnknown || snapshot.ObservedAt.IsZero() || (!now.IsZero() && now.Sub(snapshot.ObservedAt) > policy.FreshnessMaxAge) {
		return Status{State: StatusUnknown, Reasons: []StatusReason{{Code: "stale_source", Message: "De hosttelemetrie is verouderd; status is Onbekend."}}}
	}
	cores := len(snapshot.CPU.PerCore)
	if cores < 1 {
		cores = 1
	}
	if snapshot.Load.One >= float64(cores)*policy.SaturationLoadPerCore && snapshot.Load.Five >= float64(cores)*policy.HighLoadPerCore {
		result.State = StatusDegraded
		result.Reasons = append(result.Reasons, StatusReason{Code: "load_sustained_saturation", Message: fmt.Sprintf("Load %.2f blijft hoog voor %d cores; verzadiging is waarschijnlijk.", snapshot.Load.One, cores)})
	} else if snapshot.Load.One >= float64(cores)*policy.HighLoadPerCore {
		result.State = StatusDegraded
		result.Reasons = append(result.Reasons, StatusReason{Code: "load_high", Message: fmt.Sprintf("Load %.2f is hoog voor %d cores; controleer de trend.", snapshot.Load.One, cores)})
	}
	if snapshot.Memory.UtilizationPercent >= policy.HighMemoryPercent {
		result.State = StatusDegraded
		result.Reasons = append(result.Reasons, StatusReason{Code: "memory_high", Message: fmt.Sprintf("Geheugengebruik is %.1f%%; beschikbare marge is beperkt.", snapshot.Memory.UtilizationPercent)})
	}
	if !snapshot.Time.Synchronized {
		result.State = StatusDegraded
		result.Reasons = append(result.Reasons, StatusReason{Code: "time_unsynchronized", Message: "De hostklok is niet gesynchroniseerd."})
	}
	return result
}

func (r RawCPU) IOWaitPercentValue() float64 {
	if r.IOWaitPercent == nil {
		return 0
	}
	return *r.IOWaitPercent
}
func percent(value float64) error {
	if math.IsNaN(value) || math.IsInf(value, 0) || value < 0 || value > 100 {
		return errors.New("host percentage is outside 0-100")
	}
	return nil
}
func ratioPercent(part, total uint64) float64 {
	if total == 0 {
		return 0
	}
	return float64(part) / float64(total) * 100
}
func formatNumber(value float64) string { return fmt.Sprintf("%.6g", value) }
func cloneFloat(value *float64) *float64 {
	if value == nil {
		return nil
	}
	copy := *value
	return &copy
}
func utcPtr(value *time.Time) *time.Time {
	if value == nil {
		return nil
	}
	copy := value.UTC()
	return &copy
}
func timeState(synchronized bool, freshness string) string {
	if freshness != Fresh {
		return StatusUnknown
	}
	if synchronized {
		return StatusHealthy
	}
	return StatusDegraded
}
