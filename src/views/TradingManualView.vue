<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { bands, checks, maximum, ranges } from './b1-scoring'
import { factors, metrics } from './b1-pattern'
import { relativeFactors, riskFactors, volumeFactors } from './b1-volume-price'
import { formulas } from './eastmoney-formulas'

const readings = {
  my_macd: 'DIF 为 12 日与 26 日 EMA 之差，DEA 为 DIF 的 9 日 EMA。DIF 上穿零轴当天加粗红柱，下穿当天加粗绿柱。触发条件看 DIF 与零轴的交叉，柱高取 2 × (DIF − DEA)。源码中柱宽参数为 8。',
  my_vol: '当日成交量严格低于此前 5 个交易日的最低量时，量柱下半段标黄。等于前低不标黄，第三章的地量比仍给 5 分。两次缩量另按各阶段的均量比核对。',
  单针: '白线看短期，红线看长期，水平线标在 30 和 70。各周期按收盘价在区间最低价与最高收盘价之间的位置计算。源码另设四个内部条件，均用 := 赋值，不单独输出。',
  黄白线: '白线为收盘价连续两次做 10 日 EMA，黄线为 M1 至 M4 四条均线的平均值。按默认参数，两线分别对应第三章的短期趋势线和长线。红色 BBI 取 3、6、12、24 日均线的平均值，不参与趋势评分。',
  砖型图: '砖值比前一日升高画红柱，降低画绿柱，持平不画柱。昨日为绿柱、今日为红柱，且今日升幅达到昨日降幅的 2/3 时，用品红柱覆盖。柱高按相邻两日砖值之差的绝对值计算，颜色以 COLORMAGENTA 为准。',
}
const chapters = [
  ['scope', '一', '适用条件与买点'],
  ['account', '二', '账户总仓与持股数'],
  ['score', '三', 'B1 百分制评分'],
  ['entry', '四', '初始仓位对照表'],
  ['add', '五', '加仓与退出'],
  ['risk', '六', '交易前风险复核'],
  ['screen', 'A', '候选股筛选条件'],
  ['formulas', 'B', '东方财富自编公式'],
]
const current = ref('scope')
function updateChapter() {
  const end = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2
  current.value = chapters.filter(([id]) => end || (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= 110).at(-1)?.[0] ?? 'scope'
}
onMounted(() => {
  updateChapter()
  window.addEventListener('scroll', updateChapter, { passive: true })
})
onUnmounted(() => window.removeEventListener('scroll', updateChapter))
function printManual() {
  window.print()
}

const levels = [
  ['空仓或极低仓', '0%～20%'],
  ['轻仓', '20%～40%'],
  ['中等仓位', '40%～60%'],
  ['较高仓位', '60%～80%'],
  ['极高仓位', '80%～100%'],
]
const holdingLimits = [
  ['10 万元以下', 3],
  ['10 万～20 万元', 4],
  ['20 万～50 万元', 6],
  ['50 万～100 万元', 8],
  ['100 万～200 万元', 10],
]
</script>

<template>
  <div class="handbook">
    <article aria-labelledby="manual-title">
      <header>
        <h1 id="manual-title">B1 · B2 · B3 量化交易手册</h1>
        <p>右侧交易的买点评分与仓位管理</p>
      </header>

      <section id="scope">
        <h2>一、适用条件与买点</h2>
        <p>本手册用于已有上升结构的个股。先确认近期高点和低点依次抬高，再观察回调和重新启动。若低点仍在下移，暂停套用以下仓位表。</p>
        <table>
          <thead><tr><th>买点</th><th>识别依据</th><th>仓位用途</th></tr></thead>
          <tbody>
            <tr><th>B1　回调</th><td>低位放量后顶部量小，两次缩量，末端窄幅企稳并守住支撑。</td><td>通过量价复评并明确止损后，核对初仓上限。</td></tr>
            <tr><th>B2　确认</th><td>常见放量中阳线，收盘仍有力度，验证此前的回调已经企稳。</td><td>错过 B1 可首次建仓，已有仓位则复核加仓条件。</td></tr>
            <tr><th>B3　跟随</th><td>B2 大涨或突破后缩量收小阴或小阳，最低价未跌破 B2 低点。</td><td>偏好强势行情。仅轻仓参与，入场后不再加仓。</td></tr>
          </tbody>
        </table>
        <p class="note">三个买点是不同的入场机会。入场越晚，买价往往离止损位越远，同样的本金可能承担更大的损失。</p>
      </section>

      <section id="account">
        <h2>二、账户总仓与持股数</h2>
        <p>先按市场环境确定所有股票合计的仓位上限。指数上行、主线清晰且成交活跃时，可提高总仓。指数走弱、主线分散或成交萎缩时，降低总仓并留出现金。80% 以上仅用于特殊强势行情。</p>
        <div class="two-tables">
          <table>
            <thead><tr><th>账户仓位</th><th>占总资金</th></tr></thead>
            <tbody><tr v-for="[name, range] in levels" :key="name"><th>{{ name }}</th><td>{{ range }}</td></tr></tbody>
          </table>
          <table>
            <thead><tr><th>账户本金</th><th>最多持股</th></tr></thead>
            <tbody><tr v-for="[capital, count] in holdingLimits" :key="capital"><th>{{ capital }}</th><td>{{ count }} 只</td></tr></tbody>
          </table>
        </div>
        <p class="note">两表独立使用。持股数量是参考上限，无需凑满。新仓不得超过账户总仓上限减去当前总仓后的可用额度。</p>
      </section>

      <section id="score">
        <h2>三、B1 百分制评分</h2>
        <h3>量价分 · 同日排序</h3>
        <p>选股列表默认按量价分从高到低排列，用于观察入选后 3 至 5 个交易日的大幅波动。高分股也可能大跌。量价分不参与 B1 通过判定或仓位计算，不能跨日比较。距今涨幅的持有期随入选日变化，不参与评分。</p>
        <p><strong>量价配合 60 分</strong>　截至入选日逐日对照最近 10 根日线，包含入选日。涨跌看前收，实体看开盘和收盘。平盘不算上涨或下跌。</p>
        <ul class="definitions">
          <li v-for="item in volumeFactors" :key="item.name"><strong>{{ item.name }}</strong>　{{ item.formula }}。</li>
        </ul>
        <p><strong>同日比较 40 分</strong>　四项各占 10 分，振幅按百分数计算。</p>
        <ul class="definitions">
          <li v-for="item in relativeFactors" :key="item.name"><strong>{{ item.name }}</strong>　{{ item.formula }}。</li>
        </ul>
        <p>各项按得分从低到高排序，并列取平均名次。单项分为 10 ×（名次 − 1）÷（有效只数 − 1），与量价配合得分相加得到基础分。缺开盘价等必要数据或最大振幅为零的股票不参与排名，有效股票不足两只时不打分。搜索和筛选不改变得分。</p>
        <p><strong>风险扣分 · 最多 19 分</strong>　从基础分中扣除以下各项。最终得分最低为 0，按原值计算后保留一位小数。目的是减少高分股中的大跌，也可能错过大涨。</p>
        <ul class="definitions">
          <li v-for="item in riskFactors" :key="item.name"><strong>{{ item.name }}</strong>　{{ item.formula }}。</li>
        </ul>
        <p>最后三项各自按数值从低到高计算分位，分位 =（名次 − 1）÷（有效只数 − 1）。超过 75% 的部分每高 1 个百分点扣 0.12 分，单项最多扣 3 分。并列取平均名次。</p>
        <h3>形态分 · B1 判定</h3>
        <p>先看底部是否放量，再看顶部有无抛压。回调中依次寻找缩量、两日回升、再次缩量，最后检查地量、低位窄幅和均线支撑。成交量只描述交易活跃程度，不能据此确认主力建仓、洗盘或出货。</p>
        <p class="note"><strong>缺一项就不选。</strong> 初筛后核对 {{ metrics.length }} 项指标。每项均得分、无排除项、合计至少 75 分才通过。零分项不能由其他高分抵消。缺数据标待核，暂不选。分档为试用参数，尚未验证收益。</p>
        <table class="summary">
          <thead><tr><th>评分项</th><th>满分</th><th>计分依据</th></tr></thead>
          <tbody>
            <tr v-for="(factor, i) in factors" :key="factor.name">
              <th><RouterLink :to="{ hash: '#b1-' + i }">{{ factor.name }}</RouterLink></th>
              <td>{{ maximum(factor) }}</td><td>{{ factor.check }}</td>
            </tr>
          </tbody>
          <tfoot><tr><th>合计</th><td>100</td><td>通过全部条件后，才可对照第四章。手动填总分不能代替逐项核验。</td></tr></tfoot>
        </table>
        <h3>统一取数口径</h3>
        <p><strong>东财初筛</strong>　收盘后用本地「金叉b1」条件生成快照。白线 &gt; 黄线、KDJ（9、3、3）的 J &lt; 20、按收盘价乘股本计算的总市值 &gt; 35 亿元须同时成立。只展示最近 30 个交易日的快照，复评只看截至入选日的数据。历史回算使用本地可用股本和成分，未复权价格遇除权除息须复核。</p>
        <ul class="definitions">
          <li><strong>日线与勾值</strong>　勾值按 KDJ.J 解释，K、D 从 50 开始平滑。负值给满分，13 以内保留，超过 13 至 14 为容差区。J 是指标点数，涨跌幅另算。白线是收盘价两次 10 日 EMA，黄线为 14、28、57、114 日均线的平均值。</li>
          <li><strong>起点与启动</strong>　取入选日前 30 根日线的最高价，再向前 15 根找最低价，均不含参照日，并列取最近。起点至高点间，前收不高于高低点中值且当日涨幅至少 2% 的交易日中，选启动量比最大者，并列取最近。启动量比不足 1.5 或首波不足 6% 不选。</li>
          <li><strong>两轮量价</strong>　高点后先找连续两天缩量，再紧接两天收涨，且两根量柱均达到缩量两日均量的 1.1 倍，最后至少再留两天缩量。取最近一组满足前两段的组合。中间夹杂其他交易日、两根都无量或仅一根放量均不算。早期允许缩量大阴线。末端小阴小阳用四日涨跌幅和日内振幅近似判断，跳空时另核对开收盘实体。</li>
        </ul>
        <h3>两类形态和排除顺序</h3>
        <ul class="definitions">
          <li><strong>放量与顶部</strong>　起点至入选日，日量达到此前 10 日均量的 1.5 倍算放量，盘中最高价达到首波峰值的 95% 算高位。高位放量阴线、启动日放量阴线一律排除。除启动日本身，高位放量即排除。阴线按收盘低于开盘判断，关键开盘价缺失时待核。</li>
          <li><strong>A 杀和堆量</strong>　从峰值日起，收盘比当日及此前最多三日的最高价回落至少 12% 即排除，回看不早于峰值日。任意五日内至少三日高位放量，且最高收盘较最低收盘涨幅不超过 4%，标记高位堆量横盘（蜈蚣图）。末端重心下移超过 1.5% 且后两日均量大于前两日也排除。</li>
          <li><strong>标准型</strong>　无上述风险、没有未消化的放量阴线，末端在白线或黄线附近。回调低点须高于起点，收盘低于峰值且不低于黄线。</li>
          <li><strong>时间换空间型</strong>　只允许消化非顶部、非启动日的早期放量阴线。自峰值日和最后一根此类阴线中较晚者之后，首波高度低于 15%、15% 至不足 30%、达到 30% 分别至少横盘 10、15、20 日。最近对应天数的最高收盘较最低收盘涨幅不超过 8%，收盘距黄线不超过 3%。满足则优先归此型，其余条件照常检查。</li>
          <li><strong>执行纪律</strong>　支撑附近低吸，次日不因信号追高，量比改善也须重新确认。允许等待，失效不拖延。先写下黄线或关键支撑和退出条件。10%～15% 只作止损距离的复核参考，支撑先失效就按计划退出，不为凑幅度放宽止损。</li>
        </ul>
        <p class="note">下表 x 为计算结果，按指标标示的单位比较。按原值比档，不先取整。成交量单位须一致，分母为零或停牌时留空。</p>
        <div v-for="(factor, i) in factors" :id="'b1-' + i" :key="factor.name" class="rubric">
          <h3>{{ i + 1 }}. {{ factor.name }}　{{ maximum(factor) }} 分
          </h3>
          <table>
            <thead><tr><th>指标与算法</th><th>分档条件</th></tr></thead>
            <tbody>
              <tr v-for="m in factor.metrics" :key="m.name">
                <th scope="row">{{ m.name }}（{{ m.unit }}）<small>{{ m.formula }}</small></th>
                <td class="tiers">
                  <div v-for="tier in ranges(m)" :key="tier.score">
                    <span>{{ tier.text }}</span><strong>{{ tier.score }} 分</strong>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section id="entry">
        <h2>四、初始仓位对照表</h2>
        <p>只查首次入场的那一列。每个百分比以账户总资金为分母。三类买点分别评分，B1 得分只用于 B1。</p>
        <table class="matrix">
          <thead><tr><th>该买点评分</th><th>B1 回调</th><th>B2 确认</th><th>B3 跟随</th></tr></thead>
          <tbody>
            <tr v-for="row in bands" :key="row.min">
              <th>{{ row.label }} 分</th>
              <td>{{ row.b1 }}</td>
              <td>{{ row.b2 }}</td><td>{{ row.b3 }}</td>
            </tr>
          </tbody>
        </table>
        <p><strong>初仓上限</strong>　B1、B2、B3 分别为账户总资金的 25%、15%、8%。表中区间服从账户剩余仓位和单笔风险预算。</p>
        <p class="note">若已有 B1 持仓，改查下一节。</p>
      </section>

      <section id="add">
        <h2>五、加仓与退出</h2>
        <p>首次仓位已达到计划目标时，后续以持有和保护利润为主。若起初只建了试探仓，等走势进一步支持原判断，再复核风险。单次增加金额最多为<strong>原持仓金额的 30%</strong>。</p>
        <table>
          <thead><tr><th>当前持仓</th><th>下一步如何判断</th></tr></thead>
          <tbody>
            <tr><th>B1 已建仓</th><td>有效 B2 出现后，重新检查承接与止损距离。仅在计划仓位有余量时考虑增加。</td></tr>
            <tr><th>B2 已建仓</th><td>需要新的、独立的趋势确认，并复核位置、盈亏比与板块环境。单独出现 B3 不触发加仓。</td></tr>
            <tr><th>B3 已建仓</th><td>停止加仓。接下来 1～2 个交易日内未转强则退出。走强后跟踪趋势、移动止盈。</td></tr>
          </tbody>
        </table>
        <p class="note">加仓金额还受单股剩余额度、账户总仓余量和单笔风险预算约束。任何一项额度用尽，停止加仓。</p>
      </section>

      <section id="risk">
        <h2>六、交易前风险复核</h2>
        <p>每次建仓或加仓前，先按计划成交后的持仓估算风险。从现价跌到计划止损价，账户损失比例约为<strong>该股仓位 ×（现价 − 止损价）÷ 现价</strong>。</p>
        <p class="note">估算假设按计划价成交，未计费用、滑点和跳空风险。</p>
        <h3>下单前逐项核对</h3>
        <ol class="definitions"><li v-for="item in checks" :key="item">{{ item }}</li></ol>
        <p class="note">触及预定失效条件时按计划退出。高评分不能替代止损纪律。</p>
      </section>

      <section id="screen">
        <h2>附录 A　候选股筛选条件</h2>
        <p>筛选阶段用 B1、B1.5、B2 区分回调和不同强度的确认。B1.5 是观察标签，没有独立的仓位档位，不能套用 B3 的仓位。</p>
        <h3>数据与共同条件</h3>
        <p>准备至少 120 个交易日的日线，尽量保留 250 日。检查开高低收、成交量、5 日与 10 日均量、KDJ 的 J 值及第三章的长短趋势线。若当日最低价低于上一交易日最低价，剔除该候选。</p>
        <table>
          <thead><tr><th>筛选类型</th><th>关键条件</th></tr></thead>
          <tbody>
            <tr><th>B1</th><td>价格回到趋势线附近，回调缩量。优先看成交量低于 5 日和 10 日均量、J 值低于 20 的形态。</td></tr>
            <tr><th>B1.5</th><td>前一交易日具备 B1 基础，且前一交易日的 J 值低于 20。本交易日涨幅不超过 5%，观察回调后的承接与温和确认。</td></tr>
            <tr><th>B2</th><td>本交易日涨幅超过 5%，同时检查价格与趋势线的距离、量能及收盘强度。仅凭涨幅不能判定。</td></tr>
          </tbody>
        </table>
        <p class="note">筛选通过后，再核对买点、仓位和止损风险。筛选条件与评分分开使用，同一项条件不重复加分。</p>
      </section>
      <section id="formulas">
        <h2>附录 B　东方财富自编公式</h2>
        <p>在东方财富「公式管理器 → 用户公式 → 其它系」查看。参数与源码取自本机公式库，后续修改不会自动同步。量价复评使用黄白线和 my_vol 地量口径。my_macd、单针、砖型图保留作辅助复核，与旧版盈亏比和板块强弱均不另计分。</p>
        <div v-for="formula in formulas" :key="formula.name" class="formula">
          <h3>{{ formula.name }}</h3>
          <p v-if="formula.parameters" class="note">{{ formula.parameters }}</p>
          <p>{{ readings[formula.name] }}</p>
          <ul v-if="formula.name === '单针'" class="definitions">
            <li>四线归零买　短期、10 日、20 日、长期均 ≤ 6。</li>
            <li>白线下20买　短期 ≤ 20，且长期 ≥ 60。</li>
            <li>白穿红线买　短期上穿长期，且长期 &lt; 20。</li>
            <li>白穿黄线买　短期上穿 10 日线，且 10 日线 &lt; 30。</li>
          </ul>
          <details>
            <summary>查看 {{ formula.name }} 源码</summary>
            <pre><code>{{ formula.source }}</code></pre>
          </details>
        </div>
      </section>
      <footer>量化交易手册 · 试用版　评分衡量形态符合程度，不代表胜率或预期收益。</footer>
    </article>

    <aside aria-label="手册工具">
      <nav aria-label="手册目录">
        <h3>手册目录</h3>
        <RouterLink v-for="[id, number, title] in chapters" :key="id" :to="{ hash: '#' + id }"
          :aria-current="current === id ? 'location' : undefined">
          <span>{{ number }}</span>{{ title }}
        </RouterLink>
      </nav>
      <button type="button" class="print" @click="printManual">
        <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <path d="M5 7V2h10v5M5 15H2V7h16v8h-3M5 12h10v6H5zM14 9.5h2"/>
        </svg>
        打印手册
      </button>
      <h3>B1 评分细则</h3>
      <RouterLink v-for="(factor, i) in factors" :key="factor.name" :to="{ hash: '#b1-' + i }">
        {{ factor.name }}<span>{{ maximum(factor) }} 分</span>
      </RouterLink>
      <RouterLink class="go-score" to="/investment/scoring">进入选股</RouterLink>
    </aside>
  </div>
</template>

<style scoped src="./trading-manual.css"></style>
