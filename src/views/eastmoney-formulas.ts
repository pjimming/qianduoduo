export const formulas = [
  {
    name: 'my_macd',
    parameters: '',
    source: `{知行MACD}
{1. 计算MACD基础骨架}
DIF:EMA(CLOSE,12)-EMA(CLOSE,26);
DEA:EMA(DIF,9);
MACD:(DIF-DEA)*2,COLORSTICK; {先正常绘制所有红绿柱}

{2. 定义穿越0轴的条件}
上穿0轴:=CROSS(DIF,0); {DIF线上穿0轴的那一根K线}
下穿0轴:=CROSS(0,DIF); {DIF线下穿0轴的那一根K线}

{3. 特殊柱体加粗变色绘制}
{DIF上穿0轴第一根柱体，加粗画红色，宽度设为2}
STICKLINE(上穿0轴,0,MACD,8,0),COLORRED;

{DIF下穿0轴第一根柱体，加粗画绿色，宽度设为2}
STICKLINE(下穿0轴,0,MACD,8,0),COLORGREEN;`,
  },
  {
    name: 'my_vol',
    parameters: '',
    source: `VOLUME:VOL,VOLSTICK;

地量:STICKLINE(VOL<REF(LLV(VOL,5),1),0,VOL/2,10,0),COLORYELLOW;`,
  },
  {
    name: '单针',
    parameters: 'N1 = 3（范围 1～999），N2 = 21（范围 1～999）',
    source: `短期:100*(C-LLV(L,N1))/(HHV(C,N1)-LLV(L,N1)),COLORWHITE;
中期:=100*(C-LLV(L,10))/(HHV(C,10)-LLV(L,10)),COLORYELLOW;
中长期:=100*(C-LLV(L,20))/(HHV(C,20)-LLV(L,20)),COLORMAGENTA;
长期:100*(C-LLV(L,N2))/(HHV(C,N2)-LLV(L,N2)),COLORRED,LINETHICK2;
四线归零买:=IF((短期<=6 AND 中期<=6 AND 中长期<=6 AND 长期<=6),-30,0),STICK,COLOR0000FF,LINETHICK3;
白线下20买:=IF(短期<=20 AND 长期>=60,-30,0),STICK,COLOR00FFFF,LINETHICK3;
白穿红线买:=IF(((CROSS(短期,长期)AND 长期<20)),-30,0),STICK,COLOR00FF00,LINETHICK3;
白穿黄线买:=IF(((CROSS(短期,中期)AND 中期<30)),-30,0),STICK,COLORFF9150,LINETHICK3;
70,COLORYELLOW; 30,COLORYELLOW;`,
  },
  {
    name: '黄白线',
    parameters: 'M1 = 14（范围 2～999），M2 = 28（范围 2～999），M3 = 57（范围 2～999），M4 = 114（范围 2～999）',
    source: `知行短期趋势线:EMA(EMA(C,10),10),COLORFFFFFF,LINETHICK1;
MA1:=MA(CLOSE,60);
MA2:=EMA(CLOSE,13);

Z1:=STRCAT(HYBLOCK,' ');
Z2:=STRCAT(Z1,DQBLOCK);
Z3:=STRCAT(Z2,' ');
DRAWTEXT_FIX(ISLASTBAR,0,0,0,STRCAT(Z3,GNBLOCK)),COLOR00C0C0;

知行多空线:(MA(CLOSE,M1)+MA(CLOSE,M2)+MA(CLOSE,M3)+MA(CLOSE,M4))/4,COLORYELLOW;


{新增标准BBI线：3/6/12/24日均线平均}
BBI:(MA(CLOSE,3)+MA(CLOSE,6)+MA(CLOSE,12)+MA(CLOSE,24))/4,COLORRED,LINETHICK2;`,
  },
  {
    name: '砖型图',
    parameters: '',
    source: `{--- 你的原始代码部分 ---}
VAR1A:=(HHV(HIGH,4)-CLOSE)/(HHV(HIGH,4)-LLV(LOW,4))*100-90;
VAR2A:=SMA(VAR1A,4,1)+100;
VAR3A:=(CLOSE-LLV(LOW,4))/(HHV(HIGH,4)-LLV(LOW,4))*100;
VAR4A:=SMA(VAR3A,6,1);
VAR5A:=SMA(VAR4A,6,1)+100;
VAR6A:=VAR5A-VAR2A;
砖型图:=IF(VAR6A>4,VAR6A-4,0),COLORRED;

STICKLINE(REF(砖型图,1)<砖型图,砖型图,REF(砖型图,1),10,0),COLORRED;
STICKLINE(REF(砖型图,1)>砖型图,砖型图,REF(砖型图,1),10,0),COLOR00FF00;

红持绿空:=0,COLORGREEN;

AA:=(REF(砖型图,1)<砖型图);
BB:=REF(砖型图,1)>砖型图;
CC:=REF(AA,1)=0 &&(AA=1);
XG:=CC>0;

{--- 新增的优化代码部分 ---}

{1. 定义今天是否为红柱}
今天红柱:=砖型图 > REF(砖型图,1);

{2. 定义昨天是否为绿柱}
昨天绿柱:=REF(砖型图,1) < REF(砖型图,2);

{3. 计算今天红柱的高度}
红柱高度:=砖型图 - REF(砖型图,1);

{4. 计算昨天绿柱的高度}
绿柱高度:=REF(砖型图,2) - REF(砖型图,1);

{5. 判断红柱高度是否大于绿柱高度的2/3}
高度达标:=红柱高度 >= 绿柱高度 * 2 / 3;

{6. 组合条件，并用醒目的蓝色柱子进行展示}
{当满足“今天红柱”、“昨天绿柱”且“高度达标”三个条件时，绘制蓝色柱子}
STICKLINE(今天红柱 AND 昨天绿柱 AND 高度达标, 砖型图, REF(砖型图,1), 10, 0), COLORMAGENTA;
`,
  },
] as const
