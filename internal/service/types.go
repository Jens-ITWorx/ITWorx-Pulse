package service

import (
	"errors"
	"strings"
	"time"
)

const (
	StateUp           = "up"
	StateDegraded     = "degraded"
	StateDown         = "down"
	StateUnknown      = "unknown"
	RelationDependsOn = "depends_on"
	RelationBacks     = "backs"
	RelationExposes   = "exposes"
)

type Service struct {
	ID          string     `json:"id"`
	EntityID    string     `json:"entityId,omitempty"`
	SourceID    string     `json:"sourceId,omitempty"`
	Name        string     `json:"name"`
	Description string     `json:"description"`
	State       string     `json:"state"`
	Revision    int64      `json:"revision"`
	ArchivedAt  *time.Time `json:"archivedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
}

type Dependency struct {
	ID                 string     `json:"id"`
	ServiceID          string     `json:"serviceId"`
	DependsOnServiceID string     `json:"dependsOnServiceId"`
	SourceID           string     `json:"sourceId,omitempty"`
	RelationType       string     `json:"relationType"`
	Confidence         float64    `json:"confidence"`
	Confirmed          bool       `json:"confirmed"`
	FirstSeenAt        time.Time  `json:"firstSeenAt"`
	LastSeenAt         *time.Time `json:"lastSeenAt,omitempty"`
	ArchivedAt         *time.Time `json:"archivedAt,omitempty"`
}

func (s Service) Validate() error {
	if strings.TrimSpace(s.ID) == "" || len(s.ID) > 64 || strings.TrimSpace(s.Name) == "" || len(s.Name) > 160 {
		return errors.New("service identity is invalid")
	}
	if s.State != StateUp && s.State != StateDegraded && s.State != StateDown && s.State != StateUnknown {
		return errors.New("service state is invalid")
	}
	if s.Revision < 1 {
		return errors.New("service revision is invalid")
	}
	return nil
}

func (d Dependency) Validate() error {
	if strings.TrimSpace(d.ID) == "" || strings.TrimSpace(d.ServiceID) == "" || strings.TrimSpace(d.DependsOnServiceID) == "" || d.ServiceID == d.DependsOnServiceID {
		return errors.New("service dependency identity is invalid")
	}
	if d.RelationType != RelationDependsOn && d.RelationType != RelationBacks && d.RelationType != RelationExposes {
		return errors.New("service dependency relation is invalid")
	}
	if d.Confidence < 0 || d.Confidence > 1 {
		return errors.New("service dependency confidence is invalid")
	}
	return nil
}
