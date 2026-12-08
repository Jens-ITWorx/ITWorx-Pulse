package alertcontrol

import "testing"

func BenchmarkPreviewSignals1000(b *testing.B) {
	matcher := Matcher{Severities: []string{"critical"}, Labels: map[string]string{"source.type": "prometheus"}}
	signals := make([]Signal, 1000)
	for index := range signals {
		signals[index] = Signal{InstanceID: NewID(), Severity: "critical", Labels: map[string]string{"source.type": "prometheus"}}
	}
	b.ResetTimer()
	for index := 0; index < b.N; index++ {
		if _, err := PreviewSignals(matcher, signals); err != nil {
			b.Fatal(err)
		}
	}
}
