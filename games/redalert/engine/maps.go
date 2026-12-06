package engine

type MapSpec struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Width   int    `json:"width"`
	Height  int    `json:"height"`
	Theater int    `json:"theater"`
	SHA256  string `json:"sha256"`
}

var mapCatalog = []MapSpec{
	{ID: "EIGHT", Name: "卡洛登荒原", Width: 128, Height: 66, Theater: 0, SHA256: "c525c4e0adf0ef8b0370743f0a545ef72af599562308a345aa937ad02022603f"},
	{ID: "PATHBYND", Name: "彼岸之路", Width: 98, Height: 98, Theater: 0, SHA256: "445cdd1d3b0eb252961bf9e525467600e2ac13778cf35b3992bcd1cc586b2ca6"},
	{ID: "CENTRAL", Name: "中央冲突", Width: 98, Height: 98, Theater: 0, SHA256: "bed4dc608c84406ee9b036acdab697a485e86a942509030d700d2567b58b81b6"},
	{ID: "OREGARDN", Name: "矿石花园", Width: 98, Height: 98, Theater: 0, SHA256: "7cdc0f1b11311a54ef2dcb697d0a2588d38a4e1ca664d34c72fe8308654e7cf6"},
	{ID: "NEARFAR", Name: "咫尺天涯", Width: 66, Height: 66, Theater: 0, SHA256: "23004082ab8df12a832614fb16df14d82e8076a1340e36263bfdd268c275693e"},
	{ID: "OPENWAR", Name: "全面战争", Width: 128, Height: 128, Theater: 0, SHA256: "9e84d91a90584fd4284a3c0142fe3c7d4f246aeb5c1f104fc67164d9afc38708"},
	{ID: "DESOLATE", Name: "极地荒原", Width: 98, Height: 98, Theater: 1, SHA256: "ced70089acbea3aacff6a94d16bb906b240f3426e793ef4a58c48e32d2548f41"},
	{ID: "NORTHNW", Name: "西北偏北", Width: 98, Height: 98, Theater: 1, SHA256: "ee31a6ac2ea9477622831e8f49331591c81a51e78c125ca075c9c0dedee06751"},
}

func Maps() []MapSpec {
	return append([]MapSpec(nil), mapCatalog...)
}

func MapIndex(id string) (int, bool) {
	if id == "" {
		return 0, true
	}
	for index, spec := range mapCatalog {
		if spec.ID == id {
			return index, true
		}
	}
	return -1, false
}

func DefaultMapID() string {
	return mapCatalog[0].ID
}
