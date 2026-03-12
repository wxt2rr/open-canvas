from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langchain_openai import ChatOpenAI
from config import load_config
from .state import AgentState
from logger import logger

config = load_config()

class GeneralAssistant:
    def __init__(self):
        self.llm = None
        if config.text_model.api_key:
            self.llm = ChatOpenAI(
                model=config.text_model.model_name,
                api_key=config.text_model.api_key,
                base_url=config.text_model.base_url,
                temperature=0.7
            )
        else:
            logger.warning("General Assistant: No API key configured.")
        self.system_prompt = "You are a helpful General Assistant in a creative studio. Answer user questions and provide assistance."

    def invoke(self, state: AgentState):
        logger.info("General Assistant: Replying...")
        prompt = state.get("prompt")
        if not prompt:
             return {"messages": [AIMessage(content="Hello! How can I help you today?")]}
        
        context = state.get("context") or {}
        language = state.get("config", {}).get("language", "zh")
        
        # Check if we need to ask a clarification question provided by the Planner
        if context.get("clarification_needed") and context.get("query"):
            query = context.get("query")
            logger.info(f"General Assistant: Asking clarification: {query}")
            # We return the clarification question directly
            return {
                "messages": [AIMessage(content=query)],
                "task_status": "pending_clarification" # Optional flag if we track status
            }

        if self.llm:
            # Standard chat
            logger.info("General Assistant: Calling LLM...")
            system_prompt = self.system_prompt + f" Please reply in {language}."
            try:
                response = self.llm.invoke([
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=prompt)
                ])
                logger.info("General Assistant: Response generated.")
                return {"messages": [response]}
            except Exception as e:
                logger.error(f"General Assistant: LLM call failed: {e}", exc_info=True)
                return {"messages": [AIMessage(content="Sorry, I encountered an error processing your request.")]}
            
        logger.warning("General Assistant: LLM is not configured, returning placeholder.")
        return {"messages": [AIMessage(content="I am a general assistant, but my LLM is not configured.")]}

    async def astream(self, state: AgentState):
        logger.info("General Assistant: Streaming reply...")
        prompt = state.get("prompt")
        if not prompt:
            yield "Hello! How can I help you today?"
            return

        language = state.get("config", {}).get("language", "zh")
        
        if self.llm:
            system_prompt = self.system_prompt + f" Please reply in {language}."
            try:
                async for chunk in self.llm.astream([
                    SystemMessage(content=system_prompt),
                    HumanMessage(content=prompt)
                ]):
                    if chunk.content:
                        yield chunk.content
            except Exception as e:
                logger.error(f"General Assistant: LLM stream failed: {e}", exc_info=True)
                yield "Sorry, I encountered an error processing your request."
        else:
            yield "I am a general assistant, but my LLM is not configured."
