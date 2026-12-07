use cozy_chess::*;
fn val(p: Piece) -> i32 { match p { Piece::Pawn=>100, Piece::Knight=>320, Piece::Bishop=>330, Piece::Rook=>500, Piece::Queen=>900, Piece::King=>0 } }
fn mat(b:&Board,c:Color)->i32{ let mut s=0; for p in Piece::ALL { s+=val(p)*(b.pieces(p)&b.colors(c)).len() as i32 - val(p)*(b.pieces(p)&b.colors(!c)).len() as i32;} s }
fn pch(p:Piece)->char{ match p {Piece::Pawn=>'P',Piece::Knight=>'N',Piece::Bishop=>'B',Piece::Rook=>'R',Piece::Queen=>'Q',Piece::King=>'K'} }
fn san_match(b:&Board, san:&str)->Option<Move>{
    let s:String=san.chars().filter(|c|!"+#!?x=".contains(*c)).collect();
    let mut mv=vec![]; b.generate_moves(|l|{for m in l {mv.push(m);} false});
    let king=b.king(b.side_to_move());
    if s=="O-O"||s=="O-O-O" { let short=s=="O-O";
        return mv.into_iter().find(|m| m.from==king && b.colors(b.side_to_move()).has(m.to) && ((m.to.file() as u8) > (m.from.file() as u8))==short); }
    let mut c:Vec<char>=s.chars().collect();
    let promo = if c.last().map_or(false,|x|"QRBN".contains(*x)) && c.len()>=3 && c[c.len()-2].is_ascii_digit() { let p=c.pop().unwrap(); Some(match p{'Q'=>Piece::Queen,'R'=>Piece::Rook,'B'=>Piece::Bishop,_=>Piece::Knight}) } else {None};
    let piece = if c[0].is_ascii_uppercase(){ let p=c.remove(0); match p{'N'=>Piece::Knight,'B'=>Piece::Bishop,'R'=>Piece::Rook,'Q'=>Piece::Queen,_=>Piece::King} } else {Piece::Pawn};
    let n=c.len(); let to:Square=c[n-2..].iter().collect::<String>().parse().ok()?; let dis:String=c[..n-2].iter().collect();
    mv.into_iter().find(|m|{ b.piece_on(m.from)==Some(piece) && !(piece==Piece::King && b.colors(b.side_to_move()).has(m.to)) && m.to==to && m.promotion==promo &&
        dis.chars().all(|d| m.from.to_string().contains(d)) })
}
fn main(){
    let txt=std::fs::read_to_string(std::env::args().nth(1).unwrap()).unwrap();
    let thr:i32=150;
    let (mut games, mut sac)=(std::collections::HashMap::<String,i32>::new(), std::collections::HashMap::<String,i32>::new());
    let mut nosac_len=vec![]; let mut bad=0;
    for g in txt.split("[Event ").skip(1){
        let tag=|t:&str|->String{ g.split(&format!("[{} \"",t)).nth(1).map(|r|r.split('"').next().unwrap().to_string()).unwrap_or_default()};
        let (w,bl,fen)=(tag("White"),tag("Black"),tag("FEN"));
        let mut b:Board= if fen.is_empty(){Board::default()} else {Board::from_fen(&fen,false).unwrap()};
        let body=g.split("\n\n").nth(1).unwrap_or("");
        let mut clean=String::new(); let mut depth=0; for ch in body.chars(){ if ch=='{'{depth+=1;continue} if ch=='}'{depth-=1;continue} if depth==0{clean.push(ch)} }
        let mut hist:Vec<(Board,Move,bool)>=vec![]; // board before, move, capture
        let mut ok=true;
        for tok in clean.split_whitespace(){
            if tok.ends_with('.')||tok.contains("...")||["1-0","0-1","1/2-1/2","*"].contains(&tok)||tok.chars().next().unwrap().is_ascii_digit(){continue}
            match san_match(&b,tok){ Some(m)=>{ let cap=b.colors(!b.side_to_move()).has(m.to); hist.push((b.clone(),m,cap)); b.play(m);} None=>{ok=false;break} }
        }
        if !ok {bad+=1;}
        let mut did=[false,false];
        let n=hist.len();
        let mut mh:Vec<i32>=hist.iter().map(|h|mat(&h.0,Color::White)).collect(); mh.push(mat(&b,Color::White));
        let caps:Vec<Option<Square>>=hist.iter().map(|h| if h.2 {Some(h.1.to)} else {None}).collect();
        for k in 0..n { let sign= if hist[k].0.side_to_move()==Color::White {1} else {-1};
            if k+2>=mh.len() {continue} let before=mh[k]*sign; if mh[k+2]*sign > before-150 {continue}
            let traded = k+3<mh.len() && caps[k+1].is_some() && k+2<n && caps[k+2]==caps[k+1] && mh[k+3]*sign > before-150;
            if !traded { did[if sign==1{0}else{1}]=true; } }
        let plies=hist.len();
        for (name,i) in [(w.clone(),0),(bl.clone(),1)] { *games.entry(name.clone()).or_default()+=1; if did[i]{*sac.entry(name.clone()).or_default()+=1}else{nosac_len.push((name,plies))} }
    }
    for (k,v) in &games { let s=sac.get(k).copied().unwrap_or(0); println!("{k}: {s}/{v} = {:.1}%", 100.0*s as f64/ *v as f64); }
    println!("parse failures: {bad}");
    let mut by:std::collections::BTreeMap<String,Vec<usize>>=Default::default(); for (n,p) in nosac_len { by.entry(n).or_default().push((p+1)/2); }
    for (k,v) in by { let short=v.iter().filter(|x|**x<=30).count(); println!("{k} no-sac games: {} (<=30 moves: {short})", v.len()); }
}
