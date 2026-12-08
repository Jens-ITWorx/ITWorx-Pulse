package buildinfo

import "time"

// These values are replaced with -ldflags by reproducible release builds.
var (
	Version   = "development"
	Commit    = "unknown"
	BuildTime = "unknown"
)

func BuiltAt() *time.Time {
	value, err := time.Parse(time.RFC3339, BuildTime)
	if err != nil {
		return nil
	}
	value = value.UTC()
	return &value
}
