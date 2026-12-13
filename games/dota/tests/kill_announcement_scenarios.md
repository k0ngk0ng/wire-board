# 原图一血、连杀与多杀

- 按 6.83d 的 main、B1O、BIO、OPO、OP1、IUO、IPO、IRO、ISO、OQ1 检查 14 个原图 MP3 的文件、全局或本队接收、播放参数、击杀数和计时。拒绝错误路径、次序、计时、3D、金币和单次触发条件。运行 `python3 -B games/dota/tests/kill_announcement_source_e2e.py --registered`。
- 在 `hero_bounty_match_e2e.mjs` 已有金额和归属场景中同步核对一血声音。反补、自杀、中立、无参与兵塔补刀和持盾原地复活均不能抢走下一次一血。多个贡献者分金只播一次，死亡回放和恢复不能重复发钱或播音。
- 通过 `node games/dota/tests/kill_announcement_match_e2e.mjs` 核对全局一血、个人连续击杀 3 至 10 及以上、18 秒内双杀、三杀、四杀、五杀及以上。个人多杀在第 30 帧播报，重叠事件不互相覆盖。阵营连续五次及以上击杀时，1.5 秒后仅本队听到 Ownage。对方回击中断阵营连杀，个人死亡重置连续击杀，独立的多杀仍按 18 秒判断。敌方击杀、计时、授权声音和待播状态须在重连后正确保留。
- `python3 -B games/dota/tests/silencer_audio_browser.py --announcer` 核对 14 段原声可经平台音频解码并有非零输出。相机远离、阵营、观战、静音和恢复分别验证，准备完成后不发生音频下载。
