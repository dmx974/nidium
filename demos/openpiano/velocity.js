// Shared by the concert transport and the reference player. The normalized
// hand tracking control runs from -1 to 1, with the original response at 0.
export const response=(v=0)=>1+.55*v;
export const concertVelocity=.58;
export const velocityValue=u=>Math.abs(u-.5)<.022?0:Math.max(-1,Math.min(1,Math.round(200*u-100)/100));
export function velocitySlider(c,x,y,w,value){
    const left=x+15,span=w-30,knob=left+(1+value)*span/2;
    c.save();
    c.fillStyle="rgba(22,22,22,.92)";
    c.beginPath();c.roundRect(x,y,w,38,12);c.fill();
    c.fontFamily="Segoe UI";c.fontSize=12;c.textBaseline="middle";
    c.fillStyle="#fcf4e6";c.textAlign="left";c.fillText("Velocity",left,y+11);
    c.fillStyle="#ecc28a";c.textAlign="right";c.fillText(Math.round(100*response(value))+"%",left+span,y+11);
    c.fillStyle="#61584c";c.fillRect(left,y+25,span,3);
    c.fillStyle="#ecc28a";c.fillRect(left,y+25,knob-left,3);
    c.fillRect(left+span/2-1,y+22,2,9);
    c.fillStyle="#fcf4e6";c.beginPath();c.arc(knob,y+26.5,5,0,2*Math.PI);c.fill();
    c.restore();
    return mx=>velocityValue((mx-left)/span);
}
