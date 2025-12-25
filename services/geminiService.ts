
import { GoogleGenAI } from "@google/genai";

const getAI = () => new GoogleGenAI({ apiKey: process.env.API_KEY || '' });

export const getFashionAdvice = async (userPrompt: string, currentContext?: string) => {
  try {
    const ai = getAI();
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: `You are a world-class luxury fashion stylist for Lumière Couture. 
      Your tone is sophisticated, knowledgeable, and helpful. 
      Use your search tool if the user asks about current trends, celebrities, or news.
      Answer the following customer query about fashion, styling, or our products: ${userPrompt}
      ${currentContext ? `Context: ${currentContext}` : ''}`,
      config: {
        tools: [{ googleSearch: {} }],
        temperature: 0.7,
      },
    });
    
    const links = response.candidates?.[0]?.groundingMetadata?.groundingChunks?.map(chunk => chunk.web?.uri).filter(Boolean) || [];
    
    return {
      text: response.text,
      sources: links as string[]
    };
  } catch (error) {
    console.error("Gemini Fashion Advice Error:", error);
    return {
      text: "I apologize, but I'm having trouble connecting to my styling database. How else can I assist your wardrobe journey today?",
      sources: []
    };
  }
};

export const generateEditorialVisualization = async (productName: string, description: string) => {
  try {
    const ai = getAI();
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: {
        parts: [{
          text: `A high-end editorial fashion photograph for a luxury brand magazine. 
          A model with an elegant posture is wearing a ${productName}. 
          ${description}. 
          Cinematic lighting, minimalist background, 8k resolution, vogue aesthetic, ultra-premium.`
        }]
      }
    });

    for (const part of response.candidates[0].content.parts) {
      if (part.inlineData) {
        return `data:image/png;base64,${part.inlineData.data}`;
      }
    }
  } catch (error) {
    console.error("Editorial Visualization Error:", error);
    return null;
  }
};
