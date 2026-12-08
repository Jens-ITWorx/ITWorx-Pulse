package hostcollect

import "errors"

var (
	errNoCPUAggregate = errors.New("hostcollect: /proc/stat has no cpu aggregate line")
	errNoMemTotal     = errors.New("hostcollect: /proc/meminfo has no usable MemTotal")
	errBadLoadAverage = errors.New("hostcollect: /proc/loadavg is malformed")
	errBadUptime      = errors.New("hostcollect: /proc/uptime is malformed")
)
