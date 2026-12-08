package diskapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/itworx/pulse/internal/auth"
	"github.com/itworx/pulse/internal/disk"
	"github.com/itworx/pulse/internal/problem"
)

type Handler struct {
	Provider    disk.Provider
	MaxPageSize int
}

func (h Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet || (r.URL.Path != "/api/v1/disks" && !strings.HasPrefix(r.URL.Path, "/api/v1/disks/")) {
		http.NotFound(w, r)
		return
	}
	if _, ok := auth.PrincipalFromContext(r.Context()); !ok {
		problem.Write(w, r, http.StatusUnauthorized, "UNAUTHORIZED", "Authentication required", "Authentication is required to read disks.", nil)
		return
	}
	if err := r.Context().Err(); err != nil {
		return
	}
	snapshot, err := h.snapshot(r)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
			return
		}
		problem.Write(w, r, http.StatusServiceUnavailable, "DISKS_UNAVAILABLE", "Diskgegevens niet beschikbaar", "De diskgegevens konden niet worden gelezen.", nil)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/api/v1/disks/") {
		id := strings.TrimPrefix(r.URL.Path, "/api/v1/disks/")
		item, ok := disk.DiskByID(snapshot, id)
		if !ok {
			http.NotFound(w, r)
			return
		}
		writeJSON(w, struct {
			Source disk.Source `json:"source"`
			Disk   disk.Disk   `json:"disk"`
		}{snapshot.Source, item})
		return
	}
	limit := 50
	if value := r.URL.Query().Get("limit"); value != "" {
		parsed, parseErr := strconv.Atoi(value)
		if parseErr != nil {
			problem.Write(w, r, http.StatusBadRequest, "DISK_QUERY_INVALID", "Invalid disk query", "De disklimiet is ongeldig.", nil)
			return
		}
		limit = parsed
	}
	max := h.MaxPageSize
	if max == 0 {
		max = 100
	}
	if limit < 1 || limit > max {
		problem.Write(w, r, http.StatusBadRequest, "DISK_QUERY_INVALID", "Invalid disk query", "De disklimiet is ongeldig.", nil)
		return
	}
	if limit < len(snapshot.Disks) {
		snapshot.Disks = snapshot.Disks[:limit]
	}
	writeJSON(w, snapshot)
}
func (h Handler) snapshot(r *http.Request) (disk.Snapshot, error) {
	if h.Provider == nil {
		return disk.UnknownSnapshot(time.Now().UTC(), "disks", "unraid", "source_unavailable"), nil
	}
	return h.Provider.Snapshot(r.Context())
}
func writeJSON(w http.ResponseWriter, value any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, max-age=5")
	_ = json.NewEncoder(w).Encode(value)
}
