package relay

import (
	"github.com/summmer121/spark-token/constant"
	"github.com/summmer121/spark-token/relay/channel"
	"github.com/summmer121/spark-token/relay/channel/advancedcustom"
	"github.com/summmer121/spark-token/relay/channel/ali"
	"github.com/summmer121/spark-token/relay/channel/aws"
	"github.com/summmer121/spark-token/relay/channel/baidu"
	"github.com/summmer121/spark-token/relay/channel/baidu_v2"
	"github.com/summmer121/spark-token/relay/channel/claude"
	"github.com/summmer121/spark-token/relay/channel/cloudflare"
	"github.com/summmer121/spark-token/relay/channel/codex"
	"github.com/summmer121/spark-token/relay/channel/cohere"
	"github.com/summmer121/spark-token/relay/channel/coze"
	"github.com/summmer121/spark-token/relay/channel/deepseek"
	"github.com/summmer121/spark-token/relay/channel/dify"
	"github.com/summmer121/spark-token/relay/channel/gemini"
	"github.com/summmer121/spark-token/relay/channel/jimeng"
	"github.com/summmer121/spark-token/relay/channel/jina"
	"github.com/summmer121/spark-token/relay/channel/minimax"
	"github.com/summmer121/spark-token/relay/channel/mistral"
	"github.com/summmer121/spark-token/relay/channel/mokaai"
	"github.com/summmer121/spark-token/relay/channel/moonshot"
	"github.com/summmer121/spark-token/relay/channel/sparktoken"
	"github.com/summmer121/spark-token/relay/channel/ollama"
	"github.com/summmer121/spark-token/relay/channel/openai"
	"github.com/summmer121/spark-token/relay/channel/palm"
	"github.com/summmer121/spark-token/relay/channel/perplexity"
	"github.com/summmer121/spark-token/relay/channel/replicate"
	"github.com/summmer121/spark-token/relay/channel/siliconflow"
	"github.com/summmer121/spark-token/relay/channel/sub2api"
	"github.com/summmer121/spark-token/relay/channel/submodel"
	"github.com/summmer121/spark-token/relay/channel/tencent"
	"github.com/summmer121/spark-token/relay/channel/vertex"
	"github.com/summmer121/spark-token/relay/channel/volcengine"
	"github.com/summmer121/spark-token/relay/channel/xai"
	"github.com/summmer121/spark-token/relay/channel/xunfei"
	"github.com/summmer121/spark-token/relay/channel/zhipu"
	"github.com/summmer121/spark-token/relay/channel/zhipu_4v"
)

// GetAdaptor returns the adaptor that serves an API type. A nil result means
// no adaptor serves the type.
func GetAdaptor(apiType int) channel.Adaptor {
	switch apiType {
	case constant.APITypeAli:
		return &ali.Adaptor{}
	case constant.APITypeAnthropic:
		return &claude.Adaptor{}
	case constant.APITypeBaidu:
		return &baidu.Adaptor{}
	case constant.APITypeGemini:
		return &gemini.Adaptor{}
	case constant.APITypeOpenAI:
		return &openai.Adaptor{}
	case constant.APITypePaLM:
		return &palm.Adaptor{}
	case constant.APITypeTencent:
		return &tencent.DispatchAdaptor{}
	case constant.APITypeXunfei:
		return &xunfei.Adaptor{}
	case constant.APITypeZhipu:
		return &zhipu.Adaptor{}
	case constant.APITypeZhipuV4:
		return &zhipu_4v.Adaptor{}
	case constant.APITypeOllama:
		return &ollama.Adaptor{}
	case constant.APITypePerplexity:
		return &perplexity.Adaptor{}
	case constant.APITypeAws:
		return &aws.Adaptor{}
	case constant.APITypeCohere:
		return &cohere.Adaptor{}
	case constant.APITypeDify:
		return &dify.Adaptor{}
	case constant.APITypeJina:
		return &jina.Adaptor{}
	case constant.APITypeCloudflare:
		return &cloudflare.Adaptor{}
	case constant.APITypeSiliconFlow:
		return &siliconflow.Adaptor{}
	case constant.APITypeVertexAi:
		return &vertex.Adaptor{}
	case constant.APITypeMistral:
		return &mistral.Adaptor{}
	case constant.APITypeDeepSeek:
		return &deepseek.Adaptor{}
	case constant.APITypeMokaAI:
		return &mokaai.Adaptor{}
	case constant.APITypeVolcEngine:
		return &volcengine.Adaptor{}
	case constant.APITypeBaiduV2:
		return &baidu_v2.Adaptor{}
	case constant.APITypeOpenRouter:
		return &openai.Adaptor{}
	case constant.APITypeXinference:
		return &openai.Adaptor{}
	case constant.APITypeXai:
		return &xai.Adaptor{}
	case constant.APITypeCoze:
		return &coze.Adaptor{}
	case constant.APITypeJimeng:
		return &jimeng.Adaptor{}
	case constant.APITypeMoonshot:
		return &moonshot.Adaptor{} // Moonshot uses Claude API
	case constant.APITypeSubmodel:
		return &submodel.Adaptor{}
	case constant.APITypeMiniMax:
		return &minimax.Adaptor{}
	case constant.APITypeReplicate:
		return &replicate.Adaptor{}
	case constant.APITypeCodex:
		return &codex.Adaptor{}
	case constant.APITypeAdvancedCustom:
		return &advancedcustom.Adaptor{}
	case constant.APITypeSub2API:
		return &sub2api.Adaptor{}
	case constant.APITypeSparkToken:
		return &sparktoken.Adaptor{}
	}
	return nil
}
