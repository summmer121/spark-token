package model

// initDefaultModelMeta creates transient catalog metadata for model names that
// have enabled channel abilities but no persisted metadata row yet.
func initDefaultModelMeta(metaMap map[string]*Model, enableAbilities []AbilityWithChannel) {
	for _, ability := range enableAbilities {
		if _, exists := metaMap[ability.Model]; exists {
			continue
		}
		metaMap[ability.Model] = &Model{
			ModelName: ability.Model,
			Status:    1,
		}
	}
}
