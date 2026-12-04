import {test,expect} from '@playwright/test';
test('repeatable full-resolution export benchmark',async({page})=>{
    await page.route('**/export-harness',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><body>Benchmark</body></html>'}));
    await page.goto('/export-harness');
    const result=await page.evaluate(async()=>{
        const {renderPhotoToBlob}=await import('/src/lib/canvas.ts');
        const {DEFAULT_SETTINGS}=await import('/src/lib/settings.ts');
        const canvas=document.createElement('canvas');canvas.width=3024;canvas.height=3408;
        const ctx=canvas.getContext('2d')!;
        const img=ctx.createImageData(canvas.width,canvas.height);
        let seed=12345;
        for(let i=0;i<img.data.length;i+=4){
            seed=(Math.imul(seed,1664525)+1013904223)>>>0;
            img.data[i]=seed>>>24;img.data[i+1]=(seed>>>17)&255;img.data[i+2]=(seed>>>9)&255;img.data[i+3]=255;
        }
        ctx.putImageData(img,0,0);
        const source=await new Promise<Blob>(r=>canvas.toBlob(b=>r(b!),'image/jpeg',.92));
        canvas.width=canvas.height=0;
        const photo={id:'bench',baseBlob:source,width:3024,height:3408,sourceJpegQuality:.92,createdAtISO:'2026-01-01T00:00:00Z',timeMode:'custom' as const,timeValueISO:'2026-01-01T00:00:00Z',sourceName:'benchmark',fromFrontMirror:false,thumbUrl:'',remark:'Benchmark'};
        const settings={...DEFAULT_SETTINGS,locationEnabled:false};
        const run=async(mode:'raw'|'stamp')=>{
            const samples:number[]=[];let size=0;
            for(let i=0;i<6;i++){
                const start=performance.now();const blob=await renderPhotoToBlob(photo,settings,'jpeg',.92,mode);
                const elapsed=performance.now()-start;size=blob.size;
                if(i>0)samples.push(elapsed);
            }
            samples.sort((a,b)=>a-b);
            return {median:Math.round(samples[2]*100)/100,samples,size};
        };
        return {sourceBytes:source.size,raw:await run('raw'),stamp:await run('stamp')};
    });
    console.log('EXPORT_BENCHMARK '+JSON.stringify(result));
    expect(result.raw.size).toBeGreaterThan(0);expect(result.stamp.size).toBeGreaterThan(0);
});
