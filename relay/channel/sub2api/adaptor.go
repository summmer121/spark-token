package sub2api

import (
	"github.com/summmer121/spark-token/relay/channel/sparktoken"
)

type Adaptor struct {
	sparktoken.Adaptor
}

func (a *Adaptor) GetModelList() []string {
	return ModelList
}

func (a *Adaptor) GetChannelName() string {
	return ChannelName
}
