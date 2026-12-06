"use strict";

function circle(id,x,y,points=16000,radius=1){
  const ring=Array.from({length:points},(_,i)=>{
    const angle=i*2*Math.PI/points;
    return [x+radius*Math.cos(angle),y+radius*Math.sin(angle)];
  });
  ring.push(ring[0]);
  return {id,name:id,geometry:{type:"Polygon",coordinates:[ring]}};
}

function densePair(){
  return [circle("A",8,48),circle("B",9.55,49.55)];
}

function denseGroup(){
  return Array.from({length:4},(_,i)=>{
    const x=8+i*5;
    return [circle("A"+i,x,48),circle("B"+i,x+1.55,49.55),circle("C"+i,x+1.05,49.05)];
  }).flat();
}

module.exports={circle,densePair,denseGroup};
