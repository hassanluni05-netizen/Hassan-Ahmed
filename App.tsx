
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { INITIAL_PRODUCTS, CATEGORIES, LOOKBOOK_ITEMS } from './constants';
import { Product, CartItem, View, LookbookItem } from './types';
import { getFashionAdvice, generateEditorialVisualization } from './services/geminiService';
import { GoogleGenAI, Modality, LiveServerMessage } from '@google/genai';

// Live Helpers
function decode(base64: string) {
  const binaryString = atob(base64);
  const bytes = new Uint8Array(binaryString.length);
  for (let i = 0; i < binaryString.length; i++) bytes[i] = binaryString.charCodeAt(i);
  return bytes;
}
async function decodeAudioData(data: Uint8Array, ctx: AudioContext, sampleRate: number, numChannels: number): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer);
  const frameCount = dataInt16.length / numChannels;
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);
  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
  }
  return buffer;
}
function encode(bytes: Uint8Array) {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

const App: React.FC = () => {
  const [view, setView] = useState<View>('home');
  const [products, setProducts] = useState<Product[]>(INITIAL_PRODUCTS);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [categoryFilter, setCategoryFilter] = useState('All');
  
  // AI States
  const [aiInput, setAiInput] = useState('');
  const [aiResponse, setAiResponse] = useState<{text: string, sources: string[]} | null>(null);
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [isAiOpen, setIsAiOpen] = useState(false);
  const [editorialImage, setEditorialImage] = useState<string | null>(null);
  const [isGeneratingEditorial, setIsGeneratingEditorial] = useState(false);

  // Live Stylist
  const [isLiveActive, setIsLiveActive] = useState(false);
  const [isLiveConnecting, setIsLiveConnecting] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nextStartTimeRef = useRef(0);

  // Persistence
  useEffect(() => {
    const saved = localStorage.getItem('hassan-store-cart');
    if (saved) setCart(JSON.parse(saved));
  }, []);
  useEffect(() => localStorage.setItem('hassan-store-cart', JSON.stringify(cart)), [cart]);

  // Cart logic
  const addToCart = (product: Product, size: string) => {
    setCart(prev => {
      const existing = prev.find(item => item.id === product.id && item.selectedSize === size);
      if (existing) return prev.map(item => item.id === product.id && item.selectedSize === size ? { ...item, quantity: item.quantity + 1 } : item);
      return [...prev, { ...product, quantity: 1, selectedSize: size }];
    });
    setIsCartOpen(true);
  };
  const updateCartQuantity = (id: string, size: string, delta: number) => setCart(prev => prev.map(item => (item.id === id && item.selectedSize === size) ? { ...item, quantity: Math.max(1, item.quantity + delta) } : item));
  const removeFromCart = (id: string, size: string) => setCart(prev => prev.filter(item => !(item.id === id && item.selectedSize === size)));
  const cartTotal = cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);

  const filteredProducts = useMemo(() => (categoryFilter === 'All' ? products : products.filter(p => p.category === categoryFilter)), [products, categoryFilter]);

  // AI Actions
  const handleAiConsult = async () => {
    if (!aiInput.trim()) return;
    setIsAiLoading(true);
    const response = await getFashionAdvice(aiInput, `Customer at Hassan Online Store. Viewing: ${selectedProduct?.name || 'Homepage'}`);
    setAiResponse(response);
    setIsAiLoading(false);
  };

  const handleEditorialGen = async () => {
    if (!selectedProduct) return;
    setIsGeneratingEditorial(true);
    const img = await generateEditorialVisualization(selectedProduct.name, selectedProduct.description);
    setEditorialImage(img);
    setIsGeneratingEditorial(false);
  };

  const startLiveStylist = async () => {
    setIsLiveConnecting(true);
    try {
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY || '' });
      const inputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      const outputCtx = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      audioContextRef.current = outputCtx;
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        callbacks: {
          onopen: () => { setIsLiveConnecting(false); setIsLiveActive(true); 
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            processor.onaudioprocess = (e) => {
              const inputData = e.inputBuffer.getChannelData(0);
              const int16 = new Int16Array(inputData.length);
              for (let i = 0; i < inputData.length; i++) int16[i] = inputData[i] * 32768;
              sessionPromise.then(s => s.sendRealtimeInput({ media: { data: encode(new Uint8Array(int16.buffer)), mimeType: 'audio/pcm;rate=16000' } }));
            };
            source.connect(processor); processor.connect(inputCtx.destination);
          },
          onmessage: async (msg: LiveServerMessage) => {
            const b64 = msg.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (b64) {
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputCtx.currentTime);
              const buffer = await decodeAudioData(decode(b64), outputCtx, 24000, 1);
              const node = outputCtx.createBufferSource();
              node.buffer = buffer; node.connect(outputCtx.destination); node.start(nextStartTimeRef.current);
              nextStartTimeRef.current += buffer.duration;
            }
          },
          onclose: () => stopLiveStylist()
        },
        config: { 
          responseModalities: [Modality.AUDIO], 
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
          systemInstruction: "You are the Hassan Online Store Stylist. Provide elegant, sophisticated fashion advice."
        }
      });
    } catch (e) { setIsLiveConnecting(false); }
  };

  const stopLiveStylist = () => {
    setIsLiveActive(false); setIsLiveConnecting(false);
    streamRef.current?.getTracks().forEach(t => t.stop());
    audioContextRef.current?.close();
  };

  // UI Components
  const ProductCard = ({ product }: { product: Product }) => (
    <div className="group animate-fade-in" onClick={() => { setSelectedProduct(product); setView('product-detail'); window.scrollTo({ top: 0, behavior: 'smooth' }); setEditorialImage(null); }}>
      <div className="relative aspect-[3/4] overflow-hidden bg-neutral-100 shadow-premium group-hover:-translate-y-2 transition-all duration-700">
        <img src={product.image} alt={product.name} className="h-full w-full object-cover transition-transform duration-1000 group-hover:scale-105" />
        <div className="absolute inset-0 bg-black/0 group-hover:bg-black/5 transition-colors" />
        {product.featured && <span className="absolute top-6 left-6 text-[8px] uppercase tracking-[0.4em] font-black text-white bg-black/20 backdrop-blur px-3 py-1">Limited Release</span>}
      </div>
      <div className="mt-8">
        <h3 className="text-[11px] uppercase tracking-[0.25em] font-bold text-neutral-800">{product.name}</h3>
        <div className="flex justify-between items-baseline mt-2">
            <p className="text-[9px] uppercase tracking-widest text-neutral-400 font-bold">{product.category}</p>
            <p className="font-serif italic text-base font-bold text-neutral-900">${product.price}</p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex flex-col selection:bg-neutral-900 selection:text-white">
      {/* Premium Navigation */}
      <nav className="fixed top-0 w-full z-[80] transition-all h-24 flex items-center justify-between px-12 premium-blur border-b border-neutral-100/50">
        <div className="flex gap-16 items-center">
          <button onClick={() => setView('home')} className="flex flex-col items-start group">
            <span className="text-2xl font-serif font-black tracking-[-0.05em] leading-none group-hover:text-gold transition-all duration-500 uppercase">Hassan</span>
            <span className="text-[8px] uppercase tracking-[0.45em] font-bold text-neutral-400 -mt-0.5">Online Store</span>
          </button>
          <div className="hidden lg:flex gap-10">
            <button onClick={() => setView('shop')} className="text-[10px] uppercase tracking-[0.4em] font-bold hover:text-gold transition-all">Collections</button>
            <button onClick={() => setView('lookbook')} className="text-[10px] uppercase tracking-[0.4em] font-bold hover:text-gold transition-all">Lookbook</button>
            <button className="text-[10px] uppercase tracking-[0.4em] font-bold hover:text-gold transition-all">Atelier</button>
          </div>
        </div>
        <div className="flex items-center gap-10">
          <button onClick={() => setView('admin')} className="group relative overflow-hidden px-8 py-3 rounded-full bg-neutral-900 text-white transition-all hover:shadow-[0_10px_30px_rgba(0,0,0,0.2)] active:scale-95">
            <span className="relative z-10 text-[9px] uppercase tracking-[0.3em] font-black">Director's Desk</span>
            <div className="absolute inset-0 bg-gold translate-y-full group-hover:translate-y-0 transition-transform duration-500 ease-in-out" />
          </button>
          <button onClick={() => setIsCartOpen(true)} className="relative group p-2">
            <i className="fa-solid fa-bag-shopping text-xl group-hover:scale-110 transition-transform"></i>
            {cart.length > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-neutral-900 text-white text-[8px] flex items-center justify-center rounded-full font-black animate-bounce shadow-lg">
                    {cart.reduce((a, b) => a + b.quantity, 0)}
                </span>
            )}
          </button>
        </div>
      </nav>

      <main className="flex-grow">
        {view === 'home' && (
          <div className="animate-fade-in">
            {/* Cinematic Hero */}
            <section className="h-screen relative flex items-center justify-center overflow-hidden bg-neutral-900">
               <img src="https://images.unsplash.com/photo-1539109136881-3be0616acf4b?q=80&w=2000" className="absolute inset-0 w-full h-full object-cover animate-slow-zoom opacity-60" alt="" />
               <div className="absolute inset-0 bg-gradient-to-t from-neutral-900 via-transparent to-neutral-900/40" />
               <div className="relative z-10 text-center text-white px-6">
                 <h1 className="text-[80px] md:text-[180px] font-serif leading-none tracking-tight animate-hero-text mb-12">
                   HASSAN
                 </h1>
                 <p className="text-[12px] uppercase tracking-[1.2em] mb-16 font-bold text-gold/80 animate-reveal">Mastery of Flow & Silhouette</p>
                 <div className="flex flex-col md:flex-row gap-8 justify-center items-center animate-reveal">
                    <button onClick={() => setView('shop')} className="group relative overflow-hidden px-16 py-6 border border-white/30 text-[10px] uppercase tracking-[0.5em] font-black hover:border-white transition-all">
                        <span className="relative z-10 group-hover:text-black transition-colors duration-500">The Collection</span>
                        <div className="absolute inset-0 bg-white translate-y-full group-hover:translate-y-0 transition-transform duration-500 ease-in-out" />
                    </button>
                    <button onClick={() => setView('lookbook')} className="text-[10px] uppercase tracking-[0.5em] font-black text-white/60 hover:text-white transition-colors border-b border-transparent hover:border-white/20 pb-2">View Lookbook</button>
                 </div>
               </div>
            </section>

            {/* Prestige Section */}
            <section className="max-w-7xl mx-auto px-12 py-60">
               <div className="grid grid-cols-1 lg:grid-cols-2 gap-32 items-center mb-48">
                  <div className="animate-reveal">
                    <span className="text-[10px] uppercase tracking-[0.6em] text-gold font-black mb-8 block">Brand Manifesto</span>
                    <h2 className="text-7xl font-serif tracking-tighter leading-[0.95] mb-12">Architectural <br/>Refinement</h2>
                    <p className="text-xl text-neutral-500 font-light leading-relaxed italic max-w-lg">
                        "At Hassan Online Store, we don't just sell apparel. We curate artifacts of identity, blending heritage craftsmanship with the radical minimalism of the modern vanguard."
                    </p>
                    <button onClick={() => setView('shop')} className="mt-16 group flex items-center gap-6 text-[10px] uppercase tracking-[0.4em] font-black border-b border-neutral-900 pb-4 hover:gap-10 transition-all duration-700">
                        Explore Full Archive <i className="fa-solid fa-arrow-right-long"></i>
                    </button>
                  </div>
                  <div className="relative group overflow-hidden shadow-premium">
                     <img src="https://images.unsplash.com/photo-1594938298603-c8148c4dae35?q=80&w=1000" className="w-full aspect-[4/5] object-cover grayscale group-hover:grayscale-0 transition-all duration-[2s] scale-110 group-hover:scale-100" alt="" />
                     <div className="absolute inset-0 border-[40px] border-white/5 opacity-0 group-hover:opacity-100 transition-opacity duration-1000" />
                  </div>
               </div>

               <div className="flex flex-col md:flex-row justify-between items-end mb-24">
                 <h2 className="text-5xl font-serif tracking-tight">Core Silhouettes</h2>
                 <p className="text-neutral-400 text-[9px] uppercase tracking-[0.4em] font-black max-w-xs text-right mt-6 md:mt-0">Hand-finished artifacts from the flagship atelier.</p>
               </div>
               <div className="grid grid-cols-1 md:grid-cols-3 gap-20">
                 {products.slice(0, 3).map(p => <ProductCard key={p.id} product={p} />)}
               </div>
            </section>
          </div>
        )}

        {view === 'shop' && (
          <div className="max-w-7xl mx-auto px-12 py-48 animate-fade-in">
             <div className="flex flex-col md:flex-row justify-between items-baseline mb-40 border-b border-neutral-100 pb-24">
                <div>
                    <h1 className="text-9xl font-serif tracking-tighter leading-none">The Archive</h1>
                    <p className="text-[10px] uppercase tracking-[0.6em] text-neutral-300 font-black mt-10">Prototypes & Permanent Collection</p>
                </div>
                <div className="flex flex-wrap gap-8 mt-12 md:mt-0">
                   {CATEGORIES.map(c => (
                     <button key={c} onClick={() => setCategoryFilter(c)} className={`text-[10px] uppercase tracking-[0.4em] font-black transition-all ${categoryFilter === c ? 'text-gold border-b-2 border-gold pb-2' : 'text-neutral-300 hover:text-neutral-900'}`}>{c}</button>
                   ))}
                </div>
             </div>
             <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-12 gap-y-32">
                {filteredProducts.map(p => <ProductCard key={p.id} product={p} />)}
             </div>
          </div>
        )}

        {view === 'lookbook' && (
          <div className="h-[90vh] flex overflow-x-auto no-scrollbar snap-x snap-mandatory animate-fade-in">
             {LOOKBOOK_ITEMS.map(item => (
               <div key={item.id} className="min-w-full h-full relative snap-start group overflow-hidden">
                  <img src={item.image} className="w-full h-full object-cover grayscale brightness-50 group-hover:grayscale-0 group-hover:brightness-100 transition-all duration-[3s]" alt="" />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/40" />
                  <div className="absolute inset-0 flex flex-col justify-center items-center text-white p-12 text-center">
                     <p className="text-[12px] uppercase tracking-[1em] mb-12 animate-reveal font-black text-gold">{item.subtitle}</p>
                     <h2 className="text-[100px] md:text-[160px] font-serif tracking-tighter mb-16 animate-reveal animation-delay-200 leading-none">{item.title}</h2>
                     <button onClick={() => { setCategoryFilter('All'); setView('shop'); }} className="group relative overflow-hidden px-16 py-7 border border-white/40 text-[10px] uppercase tracking-[0.5em] font-black hover:border-white transition-all">
                        <span className="relative z-10 group-hover:text-black transition-colors duration-500">Shop this chapter</span>
                        <div className="absolute inset-0 bg-white translate-y-full group-hover:translate-y-0 transition-transform duration-500 ease-in-out" />
                    </button>
                  </div>
               </div>
             ))}
          </div>
        )}

        {view === 'product-detail' && selectedProduct && (
          <div className="max-w-7xl mx-auto px-12 py-48 animate-fade-in">
             <div className="grid grid-cols-1 lg:grid-cols-12 gap-40">
                <div className="lg:col-span-7 space-y-20">
                   <div className="aspect-[3/4] bg-neutral-100 overflow-hidden shadow-premium group">
                      <img src={selectedProduct.image} className="w-full h-full object-cover animate-reveal group-hover:scale-105 transition-transform duration-[3s]" alt="" />
                   </div>
                   {editorialImage && (
                     <div className="animate-fade-in bg-white p-20 border border-neutral-100 shadow-premium rounded-[40px] relative overflow-hidden">
                        <div className="absolute top-0 right-0 w-64 h-64 bg-gold/5 rounded-full blur-[80px]" />
                        <p className="text-[11px] uppercase tracking-[0.6em] font-black mb-12 text-neutral-300">Hassan Editorial Rendering</p>
                        <img src={editorialImage} className="w-full h-auto rounded-3xl shadow-2xl relative z-10" alt="Visualizer" />
                     </div>
                   )}
                </div>
                <div className="lg:col-span-5">
                   <div className="sticky top-48">
                      <button onClick={() => setView('shop')} className="text-[11px] uppercase tracking-[0.7em] text-neutral-300 hover:text-gold mb-24 transition-all flex items-center gap-4 group">
                        <i className="fa-solid fa-arrow-left-long group-hover:-translate-x-2 transition-transform"></i> Archive
                      </button>
                      <span className="text-[10px] uppercase tracking-[0.8em] text-gold font-black block mb-10">{selectedProduct.category}</span>
                      <h1 className="text-8xl font-serif tracking-tighter mb-12 leading-none text-neutral-900">{selectedProduct.name}</h1>
                      <p className="text-5xl font-serif italic text-neutral-900/40 mb-20">${selectedProduct.price}</p>
                      
                      <div className="space-y-16">
                         <div className="space-y-8">
                            <p className="text-[10px] uppercase tracking-[0.5em] font-black text-neutral-400">Dimensions</p>
                            <div className="flex flex-wrap gap-6">
                                {selectedProduct.sizes.map(s => (
                                <button key={s} onClick={() => addToCart(selectedProduct, s)} className="w-16 h-16 rounded-full border border-neutral-100 text-[10px] font-black hover:bg-neutral-900 hover:text-white transition-all shadow-sm active:scale-90">{s}</button>
                                ))}
                            </div>
                         </div>
                         <div className="grid grid-cols-1 gap-6">
                            <button className="w-full py-8 bg-neutral-900 text-white text-[11px] uppercase tracking-[0.6em] font-black rounded-full shadow-premium hover:shadow-[0_20px_60px_rgba(0,0,0,0.3)] hover:-translate-y-1 transition-all active:scale-95">
                                Secure Acquisition
                            </button>
                            <button 
                                onClick={handleEditorialGen} 
                                disabled={isGeneratingEditorial}
                                className="w-full py-8 border-2 border-neutral-900 text-neutral-900 text-[11px] uppercase tracking-[0.6em] font-black flex items-center justify-center gap-6 rounded-full hover:bg-neutral-900 hover:text-white transition-all duration-500"
                            >
                                {isGeneratingEditorial ? <i className="fa-solid fa-spinner fa-spin"></i> : <i className="fa-solid fa-camera-retro"></i>}
                                Conceptualize Editorial
                            </button>
                         </div>
                      </div>

                      <div className="mt-32 border-t border-neutral-100 pt-20 space-y-16">
                         <div className="animate-reveal">
                            <h4 className="text-[11px] uppercase tracking-[0.6em] font-black mb-6 text-neutral-800">The Narrative</h4>
                            <p className="text-lg text-neutral-500 font-light italic leading-relaxed">"{selectedProduct.description}"</p>
                         </div>
                         <div className="animate-reveal">
                            <h4 className="text-[11px] uppercase tracking-[0.6em] font-black mb-6 text-neutral-800">Maison Guarantee</h4>
                            <p className="text-[10px] uppercase tracking-[0.4em] text-neutral-400 font-black leading-loose">
                                100% Noble Fiber Composition • Carbon Neutral Dispatch • Global Concierge Service • Artifact Certification 00{selectedProduct.id}
                            </p>
                         </div>
                      </div>
                   </div>
                </div>
             </div>
          </div>
        )}

        {view === 'admin' && (
          <div className="max-w-7xl mx-auto px-12 py-48 animate-fade-in">
             <div className="flex justify-between items-end mb-32 border-b border-neutral-100 pb-20">
                <div>
                   <h1 className="text-8xl font-serif tracking-tighter leading-none">Director's Studio</h1>
                   <p className="text-[11px] text-gold mt-10 uppercase tracking-[0.6em] font-black">Management Console • Hassan Online Store</p>
                </div>
                <button onClick={() => setView('home')} className="px-12 py-5 bg-neutral-900 text-white text-[10px] uppercase tracking-[0.5em] font-black rounded-full hover:shadow-2xl transition-all">Exit Studio</button>
             </div>
             
             <div className="grid grid-cols-1 lg:grid-cols-4 gap-12 mb-32">
                {[
                  { label: 'Fiscal Velocity', value: '$842.2k', trend: '+18.4%', icon: 'fa-chart-line' },
                  { label: 'Curated Artifacts', value: '24', trend: 'Stable', icon: 'fa-gem' },
                  { label: 'Global Footprint', value: '18.4k', trend: '+12%', icon: 'fa-map-location-dot' },
                  { label: 'Elite Tier Clients', value: '412', trend: '+22%', icon: 'fa-crown' }
                ].map(m => (
                  <div key={m.label} className="bg-white p-12 rounded-[40px] border border-neutral-50 shadow-premium relative overflow-hidden group">
                     <div className="absolute -right-8 -bottom-8 text-8xl text-neutral-50 group-hover:text-gold/10 transition-colors duration-700">
                        <i className={`fa-solid ${m.icon}`}></i>
                     </div>
                     <p className="text-[10px] uppercase tracking-[0.5em] font-black text-neutral-300 mb-4">{m.label}</p>
                     <h3 className="text-5xl font-serif font-black mb-6 text-neutral-900">{m.value}</h3>
                     <span className="text-[9px] font-black text-gold bg-gold/5 px-4 py-1.5 rounded-full">{m.trend}</span>
                  </div>
                ))}
             </div>

             <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-12">
                {products.map(p => (
                  <div key={p.id} className="p-10 border border-neutral-50 rounded-[40px] bg-white hover:shadow-premium transition-all duration-700 group">
                     <div className="flex gap-10 mb-10 items-center">
                        <div className="w-28 h-36 rounded-2xl overflow-hidden shadow-xl">
                            <img src={p.image} className="w-full h-full object-cover grayscale group-hover:grayscale-0 transition-all duration-700" alt="" />
                        </div>
                        <div>
                           <h4 className="text-xs font-black uppercase tracking-widest text-neutral-800">{p.name}</h4>
                           <p className="text-[9px] uppercase tracking-[0.3em] text-neutral-300 mt-2 font-black">{p.category}</p>
                           <p className="text-2xl font-serif italic font-bold mt-6 text-gold">${p.price}</p>
                        </div>
                     </div>
                     <div className="flex gap-4">
                        <button className="flex-grow py-4 border border-neutral-100 text-[10px] uppercase tracking-widest font-black hover:bg-neutral-900 hover:text-white transition-all rounded-2xl">Modify Entry</button>
                        <button className="px-8 py-4 text-red-400 text-[10px] uppercase tracking-widest font-black hover:bg-red-50 transition-all rounded-2xl">Retire</button>
                     </div>
                  </div>
                ))}
             </div>
          </div>
        )}
      </main>

      {/* Cart Sidebar */}
      {isCartOpen && (
        <div className="fixed inset-0 z-[100] animate-fade-in">
          <div className="absolute inset-0 bg-neutral-900/80 backdrop-blur-2xl" onClick={() => setIsCartOpen(false)} />
          <div className="absolute right-0 top-0 h-full w-full max-w-xl bg-white shadow-2xl flex flex-col translate-x-0 transition-transform duration-700">
            <div className="p-16 border-b border-neutral-50 flex justify-between items-center">
               <div>
                    <h2 className="text-4xl font-serif tracking-tight text-neutral-900">Wardrobe</h2>
                    <p className="text-[10px] uppercase tracking-[0.5em] text-neutral-300 font-black mt-4">Selective Curation</p>
               </div>
               <button onClick={() => setIsCartOpen(false)} className="w-16 h-16 rounded-full hover:bg-neutral-50 transition-all active:scale-90"><i className="fa-solid fa-xmark text-2xl"></i></button>
            </div>
            <div className="flex-grow overflow-y-auto p-16 space-y-20 custom-scrollbar">
               {cart.length === 0 ? (
                 <div className="h-full flex flex-col items-center justify-center text-center py-20">
                    <div className="w-32 h-32 rounded-full bg-neutral-50 flex items-center justify-center mb-12 shadow-inner">
                        <i className="fa-solid fa-bag-shopping text-4xl text-neutral-100"></i>
                    </div>
                    <p className="text-neutral-300 font-serif italic text-2xl">Your curation is void.</p>
                    <button onClick={() => { setIsCartOpen(false); setView('shop'); }} className="mt-12 text-[10px] uppercase tracking-[0.5em] font-black border-b-2 border-neutral-900 pb-4">Browse Archive</button>
                 </div>
               ) : cart.map(item => (
                 <div key={`${item.id}-${item.selectedSize}`} className="flex gap-12 animate-fade-in group">
                    <div className="w-36 h-48 rounded-2xl overflow-hidden shadow-premium group-hover:scale-105 transition-transform duration-700">
                        <img src={item.image} className="w-full h-full object-cover" alt="" />
                    </div>
                    <div className="flex-grow py-4">
                       <h4 className="text-[11px] uppercase tracking-widest font-black text-neutral-800">{item.name}</h4>
                       <p className="text-[10px] uppercase tracking-[0.4em] text-neutral-300 mt-3 font-black">Dimension: {item.selectedSize}</p>
                       <div className="mt-16 flex justify-between items-center">
                          <div className="flex gap-8 items-center bg-neutral-50 px-8 py-3 rounded-full border border-neutral-100/50">
                             <button onClick={() => updateCartQuantity(item.id, item.selectedSize, -1)} className="text-xs hover:text-neutral-900 text-neutral-300"><i className="fa-solid fa-minus"></i></button>
                             <span className="text-xs font-black">{item.quantity}</span>
                             <button onClick={() => updateCartQuantity(item.id, item.selectedSize, 1)} className="text-xs hover:text-neutral-900 text-neutral-300"><i className="fa-solid fa-plus"></i></button>
                          </div>
                          <p className="text-2xl font-serif italic font-bold text-neutral-900">${item.price * item.quantity}</p>
                       </div>
                    </div>
                 </div>
               ))}
            </div>
            {cart.length > 0 && (
              <div className="p-16 bg-neutral-50 border-t border-neutral-100">
                 <div className="flex justify-between items-center mb-16">
                    <span className="text-[11px] uppercase tracking-[0.6em] font-black text-neutral-400">Transaction Value</span>
                    <span className="text-4xl font-serif font-black text-neutral-900">${cartTotal}</span>
                 </div>
                 <button className="w-full py-9 bg-neutral-900 text-white text-[11px] uppercase tracking-[0.6em] font-black rounded-full shadow-premium hover:shadow-[0_20px_60px_rgba(0,0,0,0.3)] hover:-translate-y-1 transition-all active:scale-95">
                    Finalize Transaction
                 </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Premium AI Stylist Interface */}
      <div className="fixed bottom-12 right-12 z-[90] flex flex-col items-end gap-8">
         {isAiOpen && (
           <div className="w-[500px] max-h-[700px] bg-white shadow-[0_40px_100px_rgba(0,0,0,0.4)] rounded-[50px] flex flex-col overflow-hidden animate-reveal border border-neutral-100">
              <div className="p-10 bg-neutral-900 text-white flex justify-between items-center">
                 <div className="flex items-center gap-6">
                    <div className="w-16 h-16 rounded-3xl bg-gold flex items-center justify-center text-neutral-900 shadow-xl">
                        <i className="fa-solid fa-sparkles text-2xl"></i>
                    </div>
                    <div>
                       <h4 className="text-[12px] uppercase tracking-widest font-black">Hassan AI Stylist</h4>
                       <p className="text-[9px] uppercase tracking-[0.4em] text-gold/60 font-black mt-2">Maison Concierge</p>
                    </div>
                 </div>
                 <button onClick={() => setIsAiOpen(false)} className="w-12 h-12 rounded-full border border-white/10 flex items-center justify-center hover:bg-white/10 transition-colors"><i className="fa-solid fa-xmark text-xl"></i></button>
              </div>
              <div className="flex-grow p-12 overflow-y-auto space-y-12 bg-[#fdfcfb] custom-scrollbar">
                 {aiResponse ? (
                   <div className="animate-reveal">
                      <div className="bg-white p-10 rounded-[35px] border border-neutral-100 shadow-sm relative">
                        <i className="fa-solid fa-quote-left absolute -top-4 -left-4 text-gold text-4xl opacity-20"></i>
                        <p className="text-2xl font-serif italic text-neutral-800 leading-relaxed relative z-10">{aiResponse.text}</p>
                      </div>
                      {aiResponse.sources.length > 0 && (
                        <div className="mt-12 space-y-6">
                           <p className="text-[10px] uppercase tracking-[0.5em] font-black text-neutral-300">Trend Verification Sources</p>
                           <div className="flex gap-6 flex-wrap">
                              {aiResponse.sources.map((s, i) => <a key={i} href={s} target="_blank" rel="noreferrer" className="text-[9px] uppercase tracking-widest font-black text-gold hover:text-neutral-900 border-b border-gold transition-all">Doc 0{i+1}</a>)}
                           </div>
                        </div>
                      )}
                   </div>
                 ) : (
                   <div className="py-20 flex flex-col items-center justify-center text-center max-w-xs mx-auto">
                     <i className="fa-solid fa-compass-drafting text-6xl text-neutral-50 mb-12"></i>
                     <p className="text-xl font-serif italic text-neutral-400">"Envision your next silhouette. Ask me about global trends, pairing strategies, or our material lineage."</p>
                   </div>
                 )}
                 {isAiLoading && (
                    <div className="flex flex-col items-center justify-center py-12 gap-6">
                        <div className="flex gap-4">
                            <div className="w-3 h-3 bg-gold rounded-full animate-bounce"></div>
                            <div className="w-3 h-3 bg-gold rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                            <div className="w-3 h-3 bg-gold rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                        </div>
                        <p className="text-[10px] uppercase tracking-[0.6em] text-neutral-300 font-black animate-pulse">Analyzing Global Archives...</p>
                    </div>
                 )}
              </div>
              <div className="p-10 border-t border-neutral-50 bg-white">
                 <div className="flex gap-6">
                    <input 
                      type="text" 
                      value={aiInput}
                      onChange={(e) => setAiInput(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleAiConsult()}
                      placeholder="Consult with the Stylist..."
                      className="flex-grow bg-neutral-50 border border-neutral-100 px-10 py-5 rounded-[25px] text-sm focus:outline-none focus:ring-2 focus:ring-gold/20 transition-all font-medium placeholder:text-neutral-200 shadow-inner"
                    />
                    <button onClick={handleAiConsult} className="w-16 h-16 bg-neutral-900 text-white rounded-[25px] flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-premium"><i className="fa-solid fa-paper-plane text-lg"></i></button>
                 </div>
              </div>
           </div>
         )}
         <div className="flex gap-6 items-center">
            {/* Live AI Voice Indicator */}
            {isLiveActive && (
                <div className="bg-white/90 backdrop-blur px-6 py-3 rounded-full border border-neutral-100 shadow-2xl animate-reveal flex items-center gap-4">
                    <span className="w-3 h-3 bg-red-500 rounded-full animate-pulse"></span>
                    <span className="text-[10px] uppercase tracking-[0.4em] font-black text-neutral-800">Stylist Listening</span>
                </div>
            )}
            <div className="flex gap-4">
                <button 
                onClick={() => { isLiveActive ? stopLiveStylist() : startLiveStylist(); }}
                className={`w-20 h-20 rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.3)] flex items-center justify-center text-white transition-all hover:scale-110 active:scale-90 border-8 border-white ${isLiveActive ? 'bg-red-500' : 'bg-neutral-900'}`}
                >
                {isLiveConnecting ? <i className="fa-solid fa-spinner fa-spin text-xl"></i> : isLiveActive ? <i className="fa-solid fa-microphone-slash text-xl"></i> : <i className="fa-solid fa-microphone text-xl"></i>}
                </button>
                <button 
                onClick={() => setIsAiOpen(!isAiOpen)} 
                className="w-20 h-20 bg-neutral-900 text-white rounded-full shadow-[0_20px_50px_rgba(0,0,0,0.3)] flex items-center justify-center hover:scale-110 active:scale-90 transition-all border-8 border-white"
                >
                <i className="fa-solid fa-sparkles text-2xl"></i>
                </button>
            </div>
         </div>
      </div>

      {/* Grand Footer */}
      <footer className="bg-neutral-900 text-white pt-80 pb-24 px-12 overflow-hidden relative">
         <div className="absolute top-0 right-0 w-[800px] h-[800px] bg-white/5 rounded-full blur-[250px] -translate-y-1/2 translate-x-1/2" />
         <div className="absolute bottom-0 left-0 w-[800px] h-[800px] bg-gold/5 rounded-full blur-[250px] translate-y-1/2 -translate-x-1/2" />
         
         <div className="max-w-7xl mx-auto relative z-10">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-32 mb-60">
                <div className="md:col-span-6">
                   <h2 className="text-8xl font-serif font-black tracking-tighter mb-16 leading-none">HASSAN</h2>
                   <p className="text-[12px] uppercase tracking-[0.8em] font-bold text-gold/60 mb-16">Online Store • MMXXV</p>
                   <p className="text-neutral-500 max-w-lg text-xl font-light leading-relaxed italic opacity-80 mb-20">"Defining the silhouette of modern identity through heritage craftsmanship and radical sustainable innovation."</p>
                   <div className="flex gap-16 text-3xl text-neutral-600">
                      <i className="fa-brands fa-instagram hover:text-gold transition-all cursor-pointer"></i>
                      <i className="fa-brands fa-vimeo-v hover:text-gold transition-all cursor-pointer"></i>
                      <i className="fa-brands fa-pinterest-p hover:text-gold transition-all cursor-pointer"></i>
                   </div>
                </div>
                <div className="md:col-span-3">
                   <h4 className="text-[12px] uppercase tracking-[0.6em] font-black text-neutral-500 mb-16">Archives</h4>
                   <ul className="space-y-10 text-[11px] uppercase tracking-[0.5em] font-black">
                      <li className="hover:text-gold transition-colors cursor-pointer">Collection I</li>
                      <li className="hover:text-gold transition-colors cursor-pointer">Prototypes</li>
                      <li className="hover:text-gold transition-colors cursor-pointer">Limited Drops</li>
                      <li className="hover:text-gold transition-colors cursor-pointer">Bespoke Inquiry</li>
                   </ul>
                </div>
                <div className="md:col-span-3">
                   <h4 className="text-[12px] uppercase tracking-[0.6em] font-black text-neutral-500 mb-16">Legal & Meta</h4>
                   <ul className="space-y-10 text-[11px] uppercase tracking-[0.5em] font-black">
                      <li className="hover:text-gold transition-colors cursor-pointer">Terms of Presence</li>
                      <li className="hover:text-gold transition-colors cursor-pointer">Ethical Code</li>
                      <li className="hover:text-gold transition-colors cursor-pointer">Privacy Manifesto</li>
                      <li className="hover:text-gold transition-colors cursor-pointer">Accessibility</li>
                   </ul>
                </div>
            </div>
            
            <div className="flex flex-col md:flex-row justify-between items-center border-t border-white/5 pt-20 gap-10">
                <p className="text-[11px] uppercase tracking-[0.6em] text-neutral-700 font-black">© MMXXV HASSAN ONLINE STORE • GLOBAL FLAGSHIP</p>
                <div className="flex gap-12 text-[11px] uppercase tracking-[0.5em] text-neutral-700 font-black">
                    <span className="hover:text-white transition-colors cursor-pointer">Newsletter</span>
                    <span className="hover:text-white transition-colors cursor-pointer">Contact Atelier</span>
                </div>
            </div>
         </div>
      </footer>
    </div>
  );
};

export default App;
