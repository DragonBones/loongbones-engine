/**
 * 引擎级运行时状态。独立成一个无依赖模块，供 Gear/UIPackage 等双向引用方读写，
 * 避免为了一个布尔量引入 UIPackage 的循环依赖。
 */
export const RuntimeState = {
    /** UIPackage 正在构建对象树，此时不应播放 gear 补间。 */
    constructingPackage: false
};
