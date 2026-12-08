package probe

import (
	"errors"
	"strings"
	"time"
)

const (
	TypeHTTP = "http"
	TypeTCP  = "tcp"
	TypeDNS  = "dns"
	TypeICMP = "icmp"
	TypeTLS  = "tls"
)

type Target struct {
	Scheme string `json:"scheme,omitempty"`
	Host   string `json:"host"`
	Port   int    `json:"port,omitempty"`
	Path   string `json:"path,omitempty"`
}

type Definition struct {
	ID                  string         `json:"id"`
	ServiceID           string         `json:"serviceId"`
	EndpointID          string         `json:"endpointId,omitempty"`
	Name                string         `json:"name"`
	Type                string         `json:"type"`
	Target              Target         `json:"target"`
	Interval            time.Duration  `json:"interval"`
	Timeout             time.Duration  `json:"timeout"`
	Enabled             bool           `json:"enabled"`
	ExpectedStatusCodes []int          `json:"expectedStatusCodes,omitempty"`
	FollowRedirects     bool           `json:"followRedirects"`
	VerifyTLS           bool           `json:"verifyTls"`
	ContentAssertion    map[string]any `json:"contentAssertion,omitempty"`
	SecretReference     string         `json:"secretReference,omitempty"`
	NetworkPolicyID     string         `json:"networkPolicyId,omitempty"`
	Revision            int64          `json:"revision"`
	ArchivedAt          *time.Time     `json:"archivedAt,omitempty"`
	CreatedAt           time.Time      `json:"createdAt"`
	UpdatedAt           time.Time      `json:"updatedAt"`
}

type Result struct {
	ID             string         `json:"id"`
	ProbeID        string         `json:"probeId"`
	ObservedAt     time.Time      `json:"observedAt"`
	CompletedAt    time.Time      `json:"completedAt"`
	State          string         `json:"state"`
	ResponseTimeMS *int           `json:"responseTimeMs,omitempty"`
	StatusCode     *int           `json:"statusCode,omitempty"`
	Attempts       int            `json:"attempts"`
	ErrorClass     string         `json:"errorClass,omitempty"`
	ErrorMessage   string         `json:"errorMessage,omitempty"`
	Attributes     map[string]any `json:"attributes,omitempty"`
	Certificate    *Certificate   `json:"certificate,omitempty"`
}

type Certificate struct {
	ID                string     `json:"id"`
	ServiceID         string     `json:"serviceId"`
	EndpointID        string     `json:"endpointId,omitempty"`
	ObservedAt        time.Time  `json:"observedAt"`
	ExpiresAt         *time.Time `json:"expiresAt,omitempty"`
	Issuer            string     `json:"issuer,omitempty"`
	Subject           string     `json:"subject,omitempty"`
	HostnameValid     *bool      `json:"hostnameValid,omitempty"`
	VerificationState string     `json:"verificationState"`
}

func (d Definition) Validate() error {
	if strings.TrimSpace(d.ID) == "" || strings.TrimSpace(d.ServiceID) == "" || strings.TrimSpace(d.Name) == "" || len(d.Name) > 160 || strings.TrimSpace(d.Target.Host) == "" || len(d.Target.Host) > 253 || d.Revision < 1 {
		return errors.New("probe identity is invalid")
	}
	if d.Type != TypeHTTP && d.Type != TypeTCP && d.Type != TypeDNS && d.Type != TypeICMP && d.Type != TypeTLS {
		return errors.New("probe type is invalid")
	}
	if d.Interval < 5*time.Second || d.Interval > 24*time.Hour || d.Timeout < time.Second || d.Timeout > 120*time.Second || d.Timeout >= d.Interval {
		return errors.New("probe timing is invalid")
	}
	if d.Target.Port < 0 || d.Target.Port > 65535 || len(d.Target.Path) > 2048 {
		return errors.New("probe target is invalid")
	}
	for _, code := range d.ExpectedStatusCodes {
		if code < 100 || code > 599 {
			return errors.New("probe expected status is invalid")
		}
	}
	return nil
}
