package gameapi

func validIdentifier(value string, hyphens bool) bool {
	if len(value) == 0 || value[0] < 'a' || value[0] > 'z' {
		return false
	}
	for i := 1; i < len(value); i++ {
		char := value[i]
		if char >= 'a' && char <= 'z' || char >= '0' && char <= '9' || char == '_' || hyphens && char == '-' {
			continue
		}
		return false
	}
	return true
}

func validPlayerSlotName(value string) bool {
	return len(value) <= 32 && validIdentifier(value, false)
}
