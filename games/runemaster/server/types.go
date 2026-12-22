package runemaster

type Options struct {
	Difficulty string `json:"difficulty"`
	Target     int    `json:"target"`
}

type Stone struct {
	ID         int  `json:"id"`
	Color      int  `json:"color"`
	Spirit     bool `json:"spirit"`
	SpiritLife int  `json:"spiritLife"`
	Aura       bool `json:"aura"`
	Frozen     bool `json:"frozen"`
}

type Tools struct{}

type Frame struct {
	Board       []Stone `json:"board"`
	Matched     []int   `json:"matched"`
	Groups      int     `json:"groups"`
	Combo       int     `json:"combo"`
	ScoreDelta  int     `json:"scoreDelta"`
	SpiritDelta int     `json:"spiritDelta"`
}

type Event struct {
	ID          int     `json:"id"`
	Kind        string  `json:"kind"`
	A           int     `json:"a"`
	B           int     `json:"b"`
	Frames      []Frame `json:"frames"`
	ScoreDelta  int     `json:"scoreDelta"`
	SpiritDelta int     `json:"spiritDelta"`
	Frozen      []int   `json:"frozen"`
	Storm       bool    `json:"storm"`
}

type State struct {
	Difficulty  string  `json:"difficulty,omitempty"`
	Session     string  `json:"session"`
	Revision    int     `json:"revision"`
	Columns     int     `json:"columns"`
	Rows        int     `json:"rows"`
	Board       []Stone `json:"board"`
	Spirit      int     `json:"spirit"`
	Lives       int     `json:"lives"`
	Score       int     `json:"score"`
	Target      int     `json:"target"`
	Moves       int     `json:"moves"`
	Phase       string  `json:"phase"`
	Tools       Tools   `json:"tools"`
	Hint        []int   `json:"hint"`
	Event       Event   `json:"event"`
	Seed        uint64  `json:"seed"`
	NextID      int     `json:"nextId"`
	MaxCombo    int     `json:"maxCombo"`
	StormOffset int     `json:"stormOffset"`
	StormCount  int     `json:"stormCount"`
}

type View struct {
	Difficulty    string  `json:"difficulty"`
	InitialSpirit int     `json:"initialSpirit"`
	ContinueLimit int     `json:"continueLimit"`
	StormStart    int     `json:"stormStart"`
	Session       string  `json:"session"`
	Revision      int     `json:"revision"`
	Columns       int     `json:"columns"`
	Rows          int     `json:"rows"`
	Board         []Stone `json:"board"`
	Spirit        int     `json:"spirit"`
	Lives         int     `json:"lives"`
	Score         int     `json:"score"`
	Target        int     `json:"target"`
	Moves         int     `json:"moves"`
	Phase         string  `json:"phase"`
	Tools         Tools   `json:"tools"`
	Hint          []int   `json:"hint"`
	Event         Event   `json:"event"`
	MaxCombo      int     `json:"maxCombo"`
	CanAct        bool    `json:"canAct"`
}

type Action struct {
	Type     string `json:"type"`
	Session  string `json:"session"`
	Revision int    `json:"revision"`
	A        *int   `json:"a,omitempty"`
	B        *int   `json:"b,omitempty"`
}

type pair struct {
	a int
	b int
}
