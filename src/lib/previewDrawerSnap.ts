// Semantic UI preference only; no photo or timestamp data is written.
export type DrawerSnap='closed'|'time'|'remark'|'location'|'format';
export type DrawerPoint={key:DrawerSnap;height:number;top:number};
const order:DrawerSnap[]=['closed','time','remark','location','format'];
export function drawerSnapOrder(remark:boolean,location:boolean):DrawerSnap[]{
    return order.filter(k=>(k!=='remark'||remark)&&(k!=='location'||location));
}
export function readDrawerSnap():DrawerSnap{
    try{
        const value=localStorage.getItem('timestamp-preview-drawer-snap-v1') as DrawerSnap;
        if(order.includes(value))return value;
    }catch{}
    return 'time';
}
export function resolveDrawerSnap(key:DrawerSnap,available:DrawerSnap[]):DrawerSnap{
    if(available.includes(key))return key;
    const index=order.indexOf(key);
    return [...available].reverse().find(k=>order.indexOf(k)<=index)??'closed';
}
export function nearestDrawerSnap(points:DrawerPoint[],height:number,current:DrawerSnap,hysteresis=0):DrawerSnap{
    let index=Math.max(0,points.findIndex(p=>p.key===current));
    while(index<points.length-1&&height>=(points[index].height+points[index+1].height)/2+hysteresis)index++;
    while(index>0&&height<=(points[index].height+points[index-1].height)/2-hysteresis)index--;
    return points[index].key;
}
