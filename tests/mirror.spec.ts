import {test,expect} from '@playwright/test';

test('stored front-camera mirror is preserved in preview and export at every output fit',async({page})=>{
    await page.goto('/');
    const results=await page.evaluate(async()=>{
        const {renderPhotoToCanvas,renderPhotoToBlob}=await import('/src/lib/canvas.ts');
        const {DEFAULT_SETTINGS}=await import('/src/lib/settings.ts');
        const c=document.createElement('canvas');c.width=320;c.height=240;
        const ctx=c.getContext('2d')!;ctx.fillStyle='#e02020';ctx.fillRect(0,0,160,240);ctx.fillStyle='#2020e0';ctx.fillRect(160,0,160,240);
        const baseBlob=await new Promise<Blob>(resolve=>c.toBlob(b=>resolve(b!),'image/png'));
        const read=(canvas:HTMLCanvasElement)=>{
            const g=canvas.getContext('2d')!,y=Math.floor(canvas.height*.7);
            const left=g.getImageData(Math.floor(canvas.width*.25),y,1,1).data;
            const right=g.getImageData(Math.floor(canvas.width*.75),y,1,1).data;
            return left[0]>left[2]+100&&right[2]>right[0]+100;
        };
        const results:boolean[]=[];
        for(const fromFrontMirror of [true,false]){
            const photo={id:'fixture',width:320,height:240,baseBlob,thumbUrl:'',createdAtISO:'2026-01-01T00:00:00Z',timeMode:'now' as const,timeValueISO:'2026-01-01T00:00:00Z',sourceName:'camera',fromFrontMirror};
            for(const [outputMode,fitMode] of [['original','cover'],['preset','contain'],['preset','cover']] as const){
                const settings={...DEFAULT_SETTINGS,outputMode,fitMode,presetSize:{w:400,h:300},locationEnabled:false};
                results.push(read(await renderPhotoToCanvas(photo,settings,160)));
                const blob=await renderPhotoToBlob(photo,settings,'png',1);
                const image=await createImageBitmap(blob);c.width=image.width;c.height=image.height;c.getContext('2d')!.drawImage(image,0,0);image.close();
                results.push(read(c));
            }
        }
        return results;
    });
    expect(results).toEqual(Array(12).fill(true));
});
