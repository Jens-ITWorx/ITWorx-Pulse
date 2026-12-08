package forecast

import (
	"context"
	"errors"
	"sort"
	"time"
)

const ContractVersion = "v1"

const (
	MethodLinearMedian = "linear_median_rate"
	MethodDisabled     = "disabled"
	MethodInsufficient = "insufficient_data"
	ConfidenceHigh     = "high"
	ConfidenceMedium   = "medium"
	ConfidenceLow      = "low"
	ConfidenceNone     = "none"
)

type Point struct {
	ObservedAt time.Time `json:"observedAt"`
	UsedBytes  uint64    `json:"usedBytes"`
}
type Policy struct {
	Enabled            bool
	Window             time.Duration
	MinPoints          int
	MaxPoints          int
	MinSpan            time.Duration
	BulkRateMultiplier float64
}

func (p Policy) withDefaults() Policy {
	if p.Window == 0 {
		p.Window = 30 * 24 * time.Hour
	}
	if p.MinPoints == 0 {
		p.MinPoints = 3
	}
	if p.MaxPoints == 0 {
		p.MaxPoints = 128
	}
	if p.MinSpan == 0 {
		p.MinSpan = 24 * time.Hour
	}
	if p.BulkRateMultiplier == 0 {
		p.BulkRateMultiplier = 6
	}
	return p
}
func (p Policy) Validate() error {
	if p.Window <= 0 || p.Window > 366*24*time.Hour || p.MinPoints < 2 || p.MinPoints > 128 || p.MaxPoints < p.MinPoints || p.MaxPoints > 512 || p.MinSpan <= 0 || p.MinSpan > p.Window || p.BulkRateMultiplier < 2 || p.BulkRateMultiplier > 100 {
		return errors.New("forecast policy is outside safe bounds")
	}
	return nil
}

type Forecast struct {
	EntityID         string     `json:"entityId"`
	Name             string     `json:"name"`
	Kind             string     `json:"kind"`
	Enabled          bool       `json:"enabled"`
	Method           string     `json:"method"`
	WindowSeconds    int64      `json:"windowSeconds"`
	DataPoints       int        `json:"dataPoints"`
	Confidence       string     `json:"confidence"`
	CurrentUsedBytes uint64     `json:"currentUsedBytes"`
	CapacityBytes    uint64     `json:"capacityBytes"`
	RateBytesPerDay  float64    `json:"rateBytesPerDay"`
	DaysToCapacity   *float64   `json:"daysToCapacity,omitempty"`
	ProjectedAt      *time.Time `json:"projectedAt,omitempty"`
	Reason           string     `json:"reason,omitempty"`
}
type Snapshot struct {
	ContractVersion string     `json:"contractVersion"`
	GeneratedAt     time.Time  `json:"generatedAt"`
	Policy          PolicyView `json:"policy"`
	Items           []Forecast `json:"items"`
	QualifiedCount  int        `json:"qualifiedCount"`
	Reason          string     `json:"reason,omitempty"`
}
type PolicyView struct {
	Enabled       bool   `json:"enabled"`
	WindowSeconds int64  `json:"windowSeconds"`
	MinPoints     int    `json:"minPoints"`
	Method        string `json:"method"`
}
type Provider interface {
	Snapshot(context.Context) (Snapshot, error)
}
type Adapter struct {
	Source Provider
	Policy Policy
	Now    func() time.Time
}

func (a Adapter) Snapshot(ctx context.Context) (Snapshot, error) {
	if err := ctx.Err(); err != nil {
		return Snapshot{}, err
	}
	if a.Source == nil {
		now := time.Now().UTC()
		if a.Now != nil {
			now = a.Now()
		}
		return UnknownSnapshot(now, "source_unavailable"), nil
	}
	return a.Source.Snapshot(ctx)
}
func UnknownSnapshot(now time.Time, reason string) Snapshot {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	p := Policy{}.withDefaults()
	return Snapshot{ContractVersion: ContractVersion, GeneratedAt: now.UTC(), Policy: PolicyView{Enabled: false, WindowSeconds: int64(p.Window / time.Second), MinPoints: p.MinPoints, Method: MethodInsufficient}, Items: []Forecast{}, QualifiedCount: 0, Reason: reason}
}

func Predict(entityID, name, kind string, capacityBytes uint64, points []Point, now time.Time, policy Policy) (Forecast, error) {
	policy = policy.withDefaults()
	if err := policy.Validate(); err != nil {
		return Forecast{}, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	result := Forecast{EntityID: entityID, Name: name, Kind: kind, Enabled: policy.Enabled, WindowSeconds: int64(policy.Window / time.Second), Confidence: ConfidenceNone, CurrentUsedBytes: lastUsed(points), CapacityBytes: capacityBytes}
	if !policy.Enabled {
		result.Method = MethodDisabled
		result.Reason = "disabled_by_policy"
		return result, nil
	}
	if entityID == "" || name == "" {
		return Forecast{}, errors.New("forecast identity is invalid")
	}
	normalized, err := normalizePoints(points, now, policy)
	if err != nil {
		return Forecast{}, err
	}
	result.DataPoints = len(normalized)
	if len(normalized) < policy.MinPoints {
		result.Method = MethodInsufficient
		result.Reason = "insufficient_points"
		return result, nil
	}
	span := normalized[len(normalized)-1].ObservedAt.Sub(normalized[0].ObservedAt)
	if span < policy.MinSpan {
		result.Method = MethodInsufficient
		result.Reason = "insufficient_time_span"
		return result, nil
	}
	result.CurrentUsedBytes = normalized[len(normalized)-1].UsedBytes
	rates, irregular := ratesPerDay(normalized)
	if irregular {
		result.Method = MethodLinearMedian
		result.Confidence = ConfidenceLow
		result.Reason = "irregular_intervals"
		return result, nil
	}
	rate := median(rates)
	result.Method = MethodLinearMedian
	result.RateBytesPerDay = rate
	if rate <= 0 {
		result.Confidence = ConfidenceLow
		result.Reason = "no_positive_growth"
		return result, nil
	}
	if bulkImport(rates, rate, policy.BulkRateMultiplier) {
		result.Confidence = ConfidenceLow
		result.Reason = "bulk_import_detected"
		return result, nil
	}
	if capacityBytes == 0 || result.CurrentUsedBytes >= capacityBytes {
		result.Confidence = ConfidenceLow
		result.Reason = "capacity_unknown_or_reached"
		return result, nil
	}
	days := float64(capacityBytes-result.CurrentUsedBytes) / rate
	result.DaysToCapacity = &days
	projected := normalized[len(normalized)-1].ObservedAt.Add(time.Duration(days*24) * time.Hour).UTC()
	result.ProjectedAt = &projected
	if len(normalized) >= 5 && span >= 7*24*time.Hour {
		result.Confidence = ConfidenceHigh
	} else {
		result.Confidence = ConfidenceMedium
	}
	return result, nil
}

func normalizePoints(points []Point, now time.Time, policy Policy) ([]Point, error) {
	if len(points) > policy.MaxPoints {
		return nil, errors.New("forecast history exceeds bounds")
	}
	copyPoints := make([]Point, 0, len(points))
	cutoff := now.Add(-policy.Window)
	for _, point := range points {
		if point.ObservedAt.IsZero() || point.ObservedAt.After(now.Add(time.Minute)) {
			return nil, errors.New("forecast timestamp is invalid")
		}
		if point.ObservedAt.Before(cutoff) {
			continue
		}
		copyPoints = append(copyPoints, Point{ObservedAt: point.ObservedAt.UTC(), UsedBytes: point.UsedBytes})
	}
	sort.SliceStable(copyPoints, func(i, j int) bool { return copyPoints[i].ObservedAt.Before(copyPoints[j].ObservedAt) })
	dedup := make([]Point, 0, len(copyPoints))
	for _, point := range copyPoints {
		if len(dedup) > 0 && dedup[len(dedup)-1].ObservedAt.Equal(point.ObservedAt) {
			dedup[len(dedup)-1] = point
		} else {
			dedup = append(dedup, point)
		}
	}
	return dedup, nil
}
func ratesPerDay(points []Point) ([]float64, bool) {
	rates := make([]float64, 0, len(points)-1)
	intervals := make([]float64, 0, len(points)-1)
	for index := 1; index < len(points); index++ {
		duration := points[index].ObservedAt.Sub(points[index-1].ObservedAt)
		if duration <= 0 {
			continue
		}
		delta := float64(points[index].UsedBytes) - float64(points[index-1].UsedBytes)
		rates = append(rates, delta/(duration.Hours()/24))
		intervals = append(intervals, duration.Hours())
	}
	if len(intervals) < 1 {
		return rates, false
	}
	sort.Float64s(intervals)
	return rates, intervals[len(intervals)-1] > intervals[0]*10
}
func bulkImport(rates []float64, typical, multiplier float64) bool {
	if len(rates) < 2 {
		return false
	}
	if len(rates) == 2 {
		positive := make([]float64, 0, 2)
		for _, rate := range rates {
			if rate > 0 {
				positive = append(positive, rate)
			}
		}
		if len(positive) == 2 {
			sort.Float64s(positive)
			return positive[1] > positive[0]*multiplier
		}
	}
	for _, rate := range rates {
		if rate > 0 && rate > typical*multiplier {
			return true
		}
	}
	return false
}
func median(values []float64) float64 {
	if len(values) == 0 {
		return 0
	}
	copyValues := append([]float64(nil), values...)
	sort.Float64s(copyValues)
	middle := len(copyValues) / 2
	if len(copyValues)%2 == 1 {
		return copyValues[middle]
	}
	return (copyValues[middle-1] + copyValues[middle]) / 2
}
func lastUsed(points []Point) uint64 {
	if len(points) == 0 {
		return 0
	}
	return points[len(points)-1].UsedBytes
}
