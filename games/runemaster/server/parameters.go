package runemaster

const (
	columns         = 5
	rows            = 7
	colors          = 5
	initialSpirit   = 15
	defaultTarget   = 5000
	minimumTarget   = 100
	maximumTarget   = 1000000
	stormStart      = 50
	matchScore      = 100
	spiritStoneGain = 1
	maxScore        = 1 << 52
	maxCascades     = 64
)

func continueLimit(difficulty string) int {
	if difficulty == "hard" {
		return 1
	}
	return 3
}

func validDifficulty(difficulty string) bool {
	return difficulty == "easy" || difficulty == "normal" || difficulty == "hard"
}
