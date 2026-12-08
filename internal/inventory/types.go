package inventory

import (
	"errors"
	"strings"
	"time"
)

type Entity struct {
	ID, EntityType, CanonicalName, DisplayName, Status string
	FirstSeenAt, LastSeenAt, TombstonedAt              *time.Time
}
type Alias struct{ EntityID, SourceID, ExternalType, ExternalID string }
type Fact struct {
	EntityID, FieldName, SourceID string
	Value                         []byte
	ObservedAt                    time.Time
	Confidence                    float64
	ValidUntil                    *time.Time
}
type Override struct {
	EntityID, FieldName, UserID string
	Value                       []byte
	UpdatedAt                   time.Time
}
type Relation struct {
	ID, SourceEntityID, RelationType, TargetEntityID, SourceID string
	Confidence                                                 float64
	Confirmed                                                  bool
	FirstSeenAt, LastSeenAt, TombstonedAt                      *time.Time
}

func (a Alias) Validate() error {
	if strings.TrimSpace(a.EntityID) == "" || strings.TrimSpace(a.SourceID) == "" || strings.TrimSpace(a.ExternalType) == "" || strings.TrimSpace(a.ExternalID) == "" {
		return errors.New("alias identity fields are required")
	}
	if len(a.ExternalType) > 80 || len(a.ExternalID) > 512 {
		return errors.New("alias fields exceed bounds")
	}
	return nil
}
func (f Fact) Validate() error {
	if f.EntityID == "" || f.FieldName == "" || f.SourceID == "" || len(f.Value) == 0 || f.Confidence < 0 || f.Confidence > 1 || f.ObservedAt.IsZero() {
		return errors.New("invalid entity fact")
	}
	return nil
}
func (o Override) Validate() error {
	if o.EntityID == "" || o.FieldName == "" || len(o.Value) == 0 {
		return errors.New("invalid entity override")
	}
	return nil
}
