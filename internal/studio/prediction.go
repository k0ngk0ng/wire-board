package studio

import "fmt"

func CheckRealtimeAdmission(spec Spec, realtime bool, out *Output) error {
	if spec.SourceOnly || !realtime && spec.Source != "realtime" && spec.Fluency == nil {
		return nil
	}
	if !spec.Prediction {
		return fmt.Errorf("project.prediction 新提交的即时游戏必须声明完整浏览器规则预测")
	}
	if out != nil && !validBrowser(spec, out.Browser) {
		return fmt.Errorf("project.prediction 新提交的即时游戏缺少有效的完整浏览器规则产物")
	}
	return nil
}
