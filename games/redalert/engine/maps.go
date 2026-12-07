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
	{ID: "SUPORE", Name: "超级矿石花园", Width: 128, Height: 128, Theater: 0, SHA256: "59b23d49bd05c75ed36801b4dafcf625f1479264ecbc5b7412b86c51974ac952"},
	{ID: "ARENAVAL", Name: "竞技场山谷", Width: 128, Height: 128, Theater: 0, SHA256: "49198552e0c0ad88556db5e4cf0eb6e3e70a1a1dec25b285151692d764c9bce0"},
	{ID: "BRIDGEHD", Name: "超级桥头堡", Width: 128, Height: 128, Theater: 0, SHA256: "468f77b576514b5e0351a9daa5064d9783995f6484c4a869600beda2c50b3aca"},
	{ID: "COMBATZN", Name: "战区争霸", Width: 128, Height: 128, Theater: 0, SHA256: "6adea770c913812ffd1aeec25712ca89f1a7de20e44f9be6be48dc426452c370"},
	{ID: "THEBERG", Name: "冰山要塞", Width: 128, Height: 128, Theater: 1, SHA256: "df6ef7295431fa2540922d4476311553f50eef46b23bd641652d69a276f8d223"},
	{ID: "WATCHSTP", Name: "步步惊心", Width: 128, Height: 128, Theater: 1, SHA256: "ba6ca0bcacc6b5bee028441c1cff5c61721774ad8fd0a3f94afff7447ef55a68"},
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
