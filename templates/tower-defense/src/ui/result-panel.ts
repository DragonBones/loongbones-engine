/**
 * 结算面板（通关/失败）的 JSON UI 规格。
 *
 * 触屏必须有的东西：**重玩 / 下一关**。原来只有键盘 `R`（宿主 reload）和 `N`（宿主切关），
 * 手机上退不出去也进不了下一关。面板只发「动作」，具体怎么跳由宿主决定——
 * 模板不该知道 URL 长什么样。
 */

export const RESULT_WIDTH = 300;
export const RESULT_HEIGHT = 250;

export interface ResultPanelState {
    won: boolean;
    levelId: number;
    /** 1~3 */
    stars: number;
    /** 历史最好星数（没有记录时 null） */
    bestStars: number | null;
    lives: number;
    maxLives: number;
    /** 有没有下一关（没有就不显示按钮） */
    hasNext: boolean;
    /** 这次是否刷新了最好成绩 */
    newRecord?: boolean;
}

const COLORS = {
    panel: '#0f1722',
    border: '#3d5573',
    titleWin: '#ffe08a',
    titleLose: '#ff9a8a',
    starOn: '#ffd24a',
    starOff: '#39485a',
    text: '#c8dbe8',
    hint: '#8ba0b6',
    replay: '#2d5f3f',
    next: '#2f5170',
    newRecord: '#7dffb0',
};

/** 三颗星的字符串：亮 / 暗分开用不同颜色画，所以拆成三个 text 节点 */
export function starRow(stars: number): { filled: boolean[] } {
    return { filled: [1, 2, 3].map((n) => n <= stars) };
}

export function buildResultPanelSpec(state: ResultPanelState): Record<string, unknown> {
    const children: Record<string, unknown>[] = [
        {
            type: 'graph',
            name: 'bg',
            shape: 'rect',
            pos: [0, 0],
            size: [RESULT_WIDTH, RESULT_HEIGHT],
            corner: 14,
            fill: COLORS.panel,
            fillAlpha: 0.96,
            line: 2,
            lineColor: COLORS.border,
        },
        {
            type: 'text',
            name: 'title',
            text: state.won ? '通关！' : '失败',
            pos: [16, 14],
            size: [RESULT_WIDTH - 32, 30],
            fontSize: 22,
            bold: true,
            align: 'center',
            color: state.won ? COLORS.titleWin : COLORS.titleLose,
        },
        {
            type: 'text',
            name: 'level',
            text: state.won ? `第 ${state.levelId} 关` : `第 ${state.levelId} 关 · 生命耗尽`,
            pos: [16, 46],
            size: [RESULT_WIDTH - 32, 18],
            fontSize: 12,
            align: 'center',
            color: COLORS.hint,
        },
    ];

    const filled = starRow(state.stars).filled;
    filled.forEach((on, index) => {
        children.push({
            type: 'text',
            name: `star${index + 1}`,
            text: on ? '★' : '☆',
            pos: [RESULT_WIDTH / 2 - 81 + index * 54, 70],
            size: [54, 44],
            fontSize: 36,
            align: 'center',
            color: on ? COLORS.starOn : COLORS.starOff,
        });
    });

    children.push({
        type: 'text',
        name: 'detail',
        text: `剩余生命 ${state.lives}/${state.maxLives}    历史最佳 ${
            state.bestStars === null ? '无' : `${state.bestStars} 星`
        }`,
        pos: [16, 120],
        size: [RESULT_WIDTH - 32, 18],
        fontSize: 12,
        align: 'center',
        color: COLORS.text,
    });

    if (state.newRecord) {
        children.push({
            type: 'text',
            name: 'record',
            text: '新纪录！',
            pos: [16, 142],
            size: [RESULT_WIDTH - 32, 18],
            fontSize: 13,
            bold: true,
            align: 'center',
            color: COLORS.newRecord,
        });
    }

    children.push({
        type: 'button',
        name: 'replay',
        title: '重玩本关',
        pos: [16, RESULT_HEIGHT - 74],
        size: [(RESULT_WIDTH - 44) / 2, 44],
        corner: 10,
        fill: COLORS.replay,
        fontSize: 15,
        textColor: '#dcffe9',
    });

    if (state.hasNext) {
        children.push({
            type: 'button',
            name: 'next',
            title: '下一关',
            pos: [16 + (RESULT_WIDTH - 44) / 2 + 12, RESULT_HEIGHT - 74],
            size: [(RESULT_WIDTH - 44) / 2, 44],
            corner: 10,
            fill: COLORS.next,
            fontSize: 15,
            textColor: '#e6f3ff',
        });
    }

    children.push({
        type: 'button',
        name: 'close',
        title: '留在这个关卡看看',
        pos: [16, RESULT_HEIGHT - 24],
        size: [RESULT_WIDTH - 32, 18],
        corner: 6,
        fill: '#1a2433',
        fontSize: 11,
        textColor: '#9fb4cd',
    });

    return {
        components: {
            Result: { size: [RESULT_WIDTH, RESULT_HEIGHT], children },
        },
    };
}
