// ==============================================================================
// CONFIGURATION - Centralized Parameters
// ==============================================================================
const CONFIG = {
  // Logging configuration
  LOGGING: {
    ENABLED: true,
    LEVEL: 'DEBUG', // DEBUG, INFO, WARNING, ERROR
    CONSOLE_OUTPUT: true,
    FILE_OUTPUT: true,
    MAX_LOG_SIZE: 10 * 1024 * 1024, // 10MB
    TIMESTAMP: true
  },
  
  // API configuration
  API: {
    INNERTUBE_BASE_URL: 'https://www.youtube.com/youtubei/v1',
    CLIENT_NAME: 'ANDROID',
    CLIENT_VERSION: '20.10.38',
    TIMEOUT: 30000, // 30 seconds
    RETRY_COUNT: 3,
    RETRY_DELAY: 1000 // 1 second
  },
  
  // Download configuration
  DOWNLOAD: {
    FILE_PREFIX: 'yt-transcript-',
    FILE_EXTENSION: '.txt',
    INCLUDE_TIMESTAMP: true,
    SANITIZE_FILENAME: true
  }
};

// ==============================================================================
// LOGGING SYSTEM
// ==============================================================================
class Logger {
  constructor(config) {
    this.config = config;
    this.logs = [];
    this.levels = {
      DEBUG: 0,
      INFO: 1,
      WARNING: 2,
      ERROR: 3
    };
  }
  
  log(level, message, data = null) {
    if (!this.config.ENABLED) return;
    
    const levelNum = this.levels[level] || 0;
    const configLevelNum = this.levels[this.config.LEVEL] || 0;
    
    if (levelNum < configLevelNum) return;
    
    const timestamp = this.config.TIMESTAMP ? new Date().toISOString() : '';
    const logEntry = {
      timestamp,
      level,
      message,
      data,
      url: window.location.href
    };
    
    // Store in memory
    this.logs.push(logEntry);
    this.manageLogs();
    
    // Console output
    if (this.config.CONSOLE_OUTPUT) {
      const logMessage = `[${timestamp}] [${level}] ${message}`;
      switch (level) {
        case 'ERROR':
          console.error(logMessage, data);
          break;
        case 'WARNING':
          console.warn(logMessage, data);
          break;
        case 'INFO':
          console.info(logMessage, data);
          break;
        default:
          console.log(logMessage, data);
      }
    }
  }
  
  manageLogs() {
    // Keep logs within size limit
    const logString = JSON.stringify(this.logs);
    if (logString.length > this.config.MAX_LOG_SIZE) {
      // Remove oldest 25% of logs
      const removeCount = Math.floor(this.logs.length * 0.25);
      this.logs.splice(0, removeCount);
    }
  }
  
  debug(message, data) { this.log('DEBUG', message, data); }
  info(message, data) { this.log('INFO', message, data); }
  warning(message, data) { this.log('WARNING', message, data); }
  error(message, data) { this.log('ERROR', message, data); }
  
  exportLogs() {
    return {
      config: this.config,
      logs: this.logs,
      summary: {
        total: this.logs.length,
        byLevel: this.logs.reduce((acc, log) => {
          acc[log.level] = (acc[log.level] || 0) + 1;
          return acc;
        }, {})
      }
    };
  }
}

// Initialize logger
const logger = new Logger(CONFIG.LOGGING);

// ==============================================================================
// YOUTUBE TRANSCRIPT EXTRACTOR - INNERTUBE API
// ==============================================================================
class YouTubeTranscriptExtractor {
  constructor() {
    logger.info('YouTube Transcript Extractor initialized');
  }
  
  // Extract video ID from current URL
  getVideoId() {
    try {
      const url = window.location.href;
      logger.debug('Extracting video ID from URL', { url });
      
      // Handle different YouTube URL formats
      const patterns = [
        /(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([^&\n?#]+)/,
        /youtube\.com\/embed\/([^&\n?#]+)/,
        /youtube\.com\/v\/([^&\n?#]+)/
      ];
      
      for (const pattern of patterns) {
        const match = url.match(pattern);
        if (match && match[1]) {
          logger.info('Video ID extracted successfully', { videoId: match[1] });
          return match[1];
        }
      }
      
      throw new Error('Could not extract video ID from URL');
    } catch (error) {
      logger.error('Failed to extract video ID', { error: error.message, url: window.location.href });
      throw error;
    }
  }
  
  // Extract API key from page HTML
  async extractApiKey() {
    try {
      logger.debug('Extracting API key from page HTML');
      
      const html = document.documentElement.outerHTML;
      const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);
      
      if (!apiKeyMatch || !apiKeyMatch[1]) {
        throw new Error('Could not find INNERTUBE_API_KEY in page HTML');
      }
      
      logger.info('API key extracted successfully');
      return apiKeyMatch[1];
    } catch (error) {
      logger.error('Failed to extract API key', { error: error.message });
      throw error;
    }
  }
  
  // Make request to Innertube API with retry logic
  async makeInnertubeRequest(endpoint, apiKey, payload, retryCount = 0) {
    try {
      logger.debug(`Making Innertube API request (attempt ${retryCount + 1})`, { endpoint, payload });
      
      const response = await fetch(`${CONFIG.API.INNERTUBE_BASE_URL}/${endpoint}?key=${apiKey}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Linux; Android 10; SM-G973F) AppleWebKit/537.36'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(CONFIG.API.TIMEOUT)
      });
      
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }
      
      const data = await response.json();
      logger.info('Innertube API request successful', { endpoint, status: response.status });
      return data;
      
    } catch (error) {
      logger.warning(`Innertube API request failed (attempt ${retryCount + 1})`, { 
        error: error.message, 
        endpoint 
      });
      
      if (retryCount < CONFIG.API.RETRY_COUNT - 1) {
        logger.debug(`Retrying in ${CONFIG.API.RETRY_DELAY}ms...`);
        await new Promise(resolve => setTimeout(resolve, CONFIG.API.RETRY_DELAY));
        return this.makeInnertubeRequest(endpoint, apiKey, payload, retryCount + 1);
      }
      
      logger.error('All retry attempts failed', { error: error.message, endpoint });
      throw error;
    }
  }
  
  // Get player data using Innertube API
  async getPlayerData(videoId, apiKey) {
    const payload = {
      context: {
        client: {
          clientName: CONFIG.API.CLIENT_NAME,
          clientVersion: CONFIG.API.CLIENT_VERSION,
          androidSdkVersion: 30,
          platform: 'MOBILE'
        }
      },
      videoId
    };
    
    return this.makeInnertubeRequest('player', apiKey, payload);
  }
  
  // Extract transcript from player data
  async extractTranscript(playerData) {
    try {
      logger.debug('Extracting transcript from player data');
      
      const captionTracks = playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      
      if (!captionTracks || captionTracks.length === 0) {
        throw new Error('No caption tracks found in video');
      }
      
      logger.info(`Found ${captionTracks.length} caption tracks`);
      
      // Find best transcript track (prefer auto-generated English)
      const preferredTrack = captionTracks.find(track => 
        (track.kind === 'asr' || !track.kind) && 
        track.languageCode?.startsWith('en')
      ) || captionTracks[0];
      
      logger.info('Selected transcript track', { 
        languageCode: preferredTrack.languageCode,
        kind: preferredTrack.kind,
        name: preferredTrack.name?.simpleText
      });
      
      // Fetch transcript XML
      logger.debug('Fetching transcript from URL', { url: preferredTrack.baseUrl });
      const response = await fetch(preferredTrack.baseUrl);
      
      if (!response.ok) {
        throw new Error(`Failed to fetch transcript: HTTP ${response.status}`);
      }
      
      const xmlText = await response.text();
      logger.info('Transcript XML fetched successfully', { 
        size: xmlText.length,
        preview: xmlText.substring(0, 100) + '...'
      });
      
      return this.parseTranscriptXML(xmlText);
      
    } catch (error) {
      logger.error('Failed to extract transcript', { error: error.message });
      throw error;
    }
  }
  
  // Parse transcript XML to plain text
  parseTranscriptXML(xmlText) {
    try {
      logger.debug('Parsing transcript XML', { xmlPreview: xmlText.substring(0, 200) });
      
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlText, 'text/xml');
      
      // Check for parsing errors
      const parserError = xmlDoc.querySelector('parsererror');
      if (parserError) {
        throw new Error('XML parsing failed: ' + parserError.textContent);
      }
      
      // Try different node names for different formats
      let textNodes = xmlDoc.getElementsByTagName('text');
      if (textNodes.length === 0) {
        textNodes = xmlDoc.getElementsByTagName('p');
      }
      if (textNodes.length === 0) {
        textNodes = xmlDoc.getElementsByTagName('s');
      }
      
      logger.debug('Found text nodes', { count: textNodes.length, tagName: textNodes.length > 0 ? textNodes[0].tagName : 'none' });
      
      if (textNodes.length === 0) {
        // Try to extract any text content from the XML
        const allText = xmlDoc.documentElement?.textContent || '';
        if (allText.trim()) {
          logger.info('Extracted text from XML content directly', { textLength: allText.length });
          return {
            fullText: allText.trim(),
            segments: [{ text: allText.trim(), start: 0, duration: null }],
            metadata: {
              totalSegments: 1,
              totalDuration: 0,
              wordCount: allText.trim().split(/\s+/).length
            }
          };
        }
        throw new Error('No text content found in transcript XML');
      }
      
      logger.info(`Found ${textNodes.length} text segments in transcript`);
      
      let fullText = '';
      const segments = [];
      
      for (const node of textNodes) {
        const text = this.decodeHtmlEntities(node.textContent || '');
        const start = node.getAttribute('start');
        const duration = node.getAttribute('dur');
        
        segments.push({
          text: text.trim(),
          start: start ? parseFloat(start) : null,
          duration: duration ? parseFloat(duration) : null
        });
        
        fullText += text + ' ';
      }
      
      const result = {
        fullText: fullText.trim(),
        segments,
        metadata: {
          totalSegments: segments.length,
          totalDuration: segments[segments.length - 1]?.start || 0,
          wordCount: fullText.trim().split(/\\s+/).length
        }
      };
      
      logger.info('Transcript parsed successfully', result.metadata);
      return result;
      
    } catch (error) {
      logger.error('Failed to parse transcript XML', { error: error.message });
      throw error;
    }
  }
  
  // Decode HTML entities
  decodeHtmlEntities(text) {
    const tempElement = document.createElement('textarea');
    tempElement.innerHTML = text;
    return tempElement.value;
  }
  
  // Main extraction method
  async extract() {
    const startTime = Date.now();
    
    try {
      logger.info('Starting transcript extraction process');
      
      // Step 1: Get video ID
      const videoId = this.getVideoId();
      
      // Step 2: Extract API key
      const apiKey = await this.extractApiKey();
      
      // Step 3: Get player data
      const playerData = await this.getPlayerData(videoId, apiKey);
      
      // Step 4: Extract and parse transcript
      const transcript = await this.extractTranscript(playerData);
      
      // Add video metadata
      const videoDetails = playerData?.videoDetails;
      transcript.videoMetadata = {
        videoId,
        title: videoDetails?.title,
        author: videoDetails?.author,
        lengthSeconds: videoDetails?.lengthSeconds,
        viewCount: videoDetails?.viewCount,
        extractedAt: new Date().toISOString(),
        extractionTime: Date.now() - startTime
      };
      
      logger.info('Transcript extraction completed successfully', {
        extractionTime: transcript.videoMetadata.extractionTime,
        wordCount: transcript.metadata.wordCount
      });
      
      return transcript;
      
    } catch (error) {
      logger.error('Transcript extraction failed', {
        error: error.message,
        stack: error.stack,
        extractionTime: Date.now() - startTime
      });
      throw error;
    }
  }
}

// ==============================================================================
// FILE DOWNLOAD UTILITY
// ==============================================================================
class FileDownloader {
  static sanitizeFilename(filename) {
    if (!CONFIG.DOWNLOAD.SANITIZE_FILENAME) return filename;
    
    return filename
      .replace(/[^a-z0-9 \\-_]/gi, '')
      .replace(/\\s+/g, '-')
      .substring(0, 100);
  }
  
  static generateFilename(videoTitle, videoId) {
    const timestamp = CONFIG.DOWNLOAD.INCLUDE_TIMESTAMP ? 
      `-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}` : '';
    
    const title = videoTitle ? 
      this.sanitizeFilename(videoTitle) : 
      `video-${videoId}`;
    
    return `${CONFIG.DOWNLOAD.FILE_PREFIX}${title}${timestamp}${CONFIG.DOWNLOAD.FILE_EXTENSION}`;
  }
  
  static download(content, filename) {
    try {
      logger.info('Starting file download', { filename, size: content.length });
      
      const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.style.display = 'none';
      
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      
      URL.revokeObjectURL(url);
      
      logger.info('File download completed successfully', { filename });
      
    } catch (error) {
      logger.error('File download failed', { error: error.message, filename });
      throw error;
    }
  }
  
  static formatTranscriptForDownload(transcript) {
    const lines = [
      '='.repeat(80),
      'YOUTUBE TRANSCRIPT EXPORT',
      '='.repeat(80),
      '',
      `Video: ${transcript.videoMetadata.title || 'Unknown Title'}`,
      `Author: ${transcript.videoMetadata.author || 'Unknown Author'}`,
      `Video ID: ${transcript.videoMetadata.videoId}`,
      `Duration: ${transcript.videoMetadata.lengthSeconds ? Math.floor(transcript.videoMetadata.lengthSeconds / 60) + ':' + (transcript.videoMetadata.lengthSeconds % 60).toString().padStart(2, '0') : 'Unknown'}`,
      `Word Count: ${transcript.metadata.wordCount}`,
      `Extracted: ${transcript.videoMetadata.extractedAt}`,
      `Extraction Time: ${transcript.videoMetadata.extractionTime}ms`,
      '',
      '='.repeat(80),
      'TRANSCRIPT',
      '='.repeat(80),
      '',
      transcript.fullText,
      '',
      '='.repeat(80),
      'END OF TRANSCRIPT',
      '='.repeat(80)
    ];
    
    return lines.join('\\n');
  }
}

// ==============================================================================
// MAIN EXTENSION LOGIC
// ==============================================================================
logger.info('YouTube Shorts Transcript Extension loaded', {
  version: '2.0',
  config: CONFIG,
  url: window.location.href
});

// Message listener for popup communication
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  logger.info('Message received from extension popup', { action: request.action });
  
  if (request.action === 'download_transcript') {
    handleTranscriptDownload(sendResponse);
    return true; // Keep message channel open for async response
  }
});

// Main handler for transcript download
async function handleTranscriptDownload(sendResponse) {
  try {
    // Clear previous logs for fresh execution
    logger.logs = [];
    logger.info('Starting transcript download process');
    
    const extractor = new YouTubeTranscriptExtractor();
    const transcript = await extractor.extract();
    
    // Generate filename and download content
    const filename = FileDownloader.generateFilename(
      transcript.videoMetadata.title,
      transcript.videoMetadata.videoId
    );
    
    const content = FileDownloader.formatTranscriptForDownload(transcript);
    
    // Download transcript file
    FileDownloader.download(content, filename);
    
    // Also download detailed log if file output is enabled
    if (CONFIG.LOGGING.FILE_OUTPUT) {
      const logContent = JSON.stringify(logger.exportLogs(), null, 2);
      const logFilename = filename.replace(CONFIG.DOWNLOAD.FILE_EXTENSION, '-log.json');
      FileDownloader.download(logContent, logFilename);
    }
    
    // Send success response to popup
    sendResponse({
      success: true,
      message: 'Transcript downloaded successfully',
      data: {
        filename,
        wordCount: transcript.metadata.wordCount,
        extractionTime: transcript.videoMetadata.extractionTime
      }
    });
    
    logger.info('Transcript download process completed successfully');
    
  } catch (error) {
    logger.error('Transcript download process failed', {
      error: error.message,
      stack: error.stack
    });
    
    // Download error log
    try {
      const logContent = JSON.stringify(logger.exportLogs(), null, 2);
      FileDownloader.download(logContent, `error-log-${Date.now()}.json`);
    } catch (logError) {
      logger.error('Failed to download error log', { error: logError.message });
    }
    
    // Send error response to popup
    sendResponse({
      success: false,
      message: error.message,
      error: {
        name: error.name,
        message: error.message,
        stack: error.stack
      }
    });
  }
}