/**
 * Offline Queue Manager for Barcode Scans
 * Handles storing failed scans locally and retrying them when connectivity is restored
 */

const QUEUE_KEY = 'barcode_offline_queue';
const MAX_QUEUE_SIZE = 1000; // Prevent localStorage from growing too large
const RETRY_INTERVAL = 30000; // 30 seconds between retry attempts

class OfflineQueueManager {
  constructor() {
    this.isRetrying = false;
    this.retryTimer = null;
    this.listeners = new Set();
  }

  /**
   * Initialize the offline queue manager
   * This should be called when the application starts
   */
  init() {
    // Start retry process if there are items in the queue and we're online
    const queue = this.getQueue();
    if (queue.length > 0 && this.isOnline()) {
      this.startRetryProcess();
    }
    
    console.log('Offline queue initialized with', queue.length, 'items');
  }

  /**
   * Add a failed scan to the offline queue
   * @param {Object} scanData - The scan data that failed to submit
   * @param {string} scanData.barcode - The barcode value
   * @param {string} scanData.status - The selected status
   * @param {string} scanData.device_id - The scanner device ID
   * @param {string} scanData.error - The error message
   */
  addToQueue(scanData) {
    try {
      const queue = this.getQueue();
      
      // Prevent queue from growing too large
      if (queue.length >= MAX_QUEUE_SIZE) {
        console.warn('Offline queue is full, removing oldest entries');
        queue.splice(0, queue.length - MAX_QUEUE_SIZE + 1);
      }

      const queueItem = {
        id: Date.now() + Math.random().toString(36).substring(7),
        barcode: scanData.barcode,
        status: scanData.status,
        device_id: scanData.device_id,
        error: scanData.error,
        timestamp: new Date().toISOString(),
        retryCount: 0,
        maxRetries: 5
      };

      queue.push(queueItem);
      this.saveQueue(queue);
      
      console.log('Added scan to offline queue:', {
        id: queueItem.id,
        barcode: queueItem.barcode,
        queueSize: queue.length
      });

      // Notify listeners about queue change
      this.notifyListeners();
      
      // Start retry process if not already running
      this.startRetryProcess();
      
      return queueItem.id;
    } catch (error) {
      console.error('Failed to add scan to offline queue:', error);
      return null;
    }
  }

  /**
   * Get the current offline queue
   * @returns {Array} Array of queued scan items
   */
  getQueue() {
    try {
      const queueData = localStorage.getItem(QUEUE_KEY);
      return queueData ? JSON.parse(queueData) : [];
    } catch (error) {
      console.error('Failed to read offline queue:', error);
      return [];
    }
  }

  /**
   * Save the queue to localStorage
   * @param {Array} queue - The queue array to save
   */
  saveQueue(queue) {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch (error) {
      console.error('Failed to save offline queue:', error);
    }
  }

  /**
   * Remove an item from the queue
   * @param {string} itemId - The ID of the item to remove
   */
  removeFromQueue(itemId) {
    try {
      const queue = this.getQueue();
      const filteredQueue = queue.filter(item => item.id !== itemId);
      this.saveQueue(filteredQueue);
      this.notifyListeners();
      
      console.log('Removed item from offline queue:', itemId);
    } catch (error) {
      console.error('Failed to remove item from offline queue:', error);
    }
  }

  /**
   * Clear all items from the queue
   */
  clearQueue() {
    try {
      localStorage.removeItem(QUEUE_KEY);
      this.notifyListeners();
      console.log('Cleared offline queue');
    } catch (error) {
      console.error('Failed to clear offline queue:', error);
    }
  }

  /**
   * Get queue statistics
   * @returns {Object} Queue statistics
   */
  getQueueStats() {
    const queue = this.getQueue();
    return {
      totalItems: queue.length,
      oldestItem: queue.length > 0 ? queue[0].timestamp : null,
      newestItem: queue.length > 0 ? queue[queue.length - 1].timestamp : null,
      failedRetries: queue.filter(item => item.retryCount >= item.maxRetries).length
    };
  }

  /**
   * Start the retry process for queued items
   */
  startRetryProcess() {
    if (this.isRetrying) {
      return; // Already running
    }

    this.isRetrying = true;
    this.retryTimer = setInterval(() => {
      this.processQueue();
    }, RETRY_INTERVAL);

    console.log('Started offline queue retry process');
  }

  /**
   * Stop the retry process
   */
  stopRetryProcess() {
    if (this.retryTimer) {
      clearInterval(this.retryTimer);
      this.retryTimer = null;
    }
    this.isRetrying = false;
    console.log('Stopped offline queue retry process');
  }

  /**
   * Process the queue and attempt to retry failed scans
   */
  async processQueue() {
    const queue = this.getQueue();
    
    if (queue.length === 0) {
      this.stopRetryProcess();
      return;
    }

    console.log(`Processing offline queue: ${queue.length} items`);

    // Process items one by one to avoid overwhelming the server
    for (const item of queue) {
      if (item.retryCount >= item.maxRetries) {
        console.warn('Max retries reached for item:', item.id);
        continue;
      }

      try {
        const success = await this.retrySubmission(item);
        
        if (success) {
          this.removeFromQueue(item.id);
          console.log('Successfully retried scan:', item.id);
        } else {
          // Increment retry count
          item.retryCount++;
          const updatedQueue = this.getQueue().map(queueItem => 
            queueItem.id === item.id ? item : queueItem
          );
          this.saveQueue(updatedQueue);
        }
      } catch (error) {
        console.error('Error retrying scan:', item.id, error);
        item.retryCount++;
        const updatedQueue = this.getQueue().map(queueItem => 
          queueItem.id === item.id ? item : queueItem
        );
        this.saveQueue(updatedQueue);
      }

      // Small delay between retries to avoid overwhelming the server
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    this.notifyListeners();
  }

  /**
   * Attempt to retry a single scan submission
   * @param {Object} item - The queue item to retry
   * @returns {boolean} True if successful, false otherwise
   */
  async retrySubmission(item) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000); // 15 second timeout

      const response = await fetch('/api/barcodes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          barcode: item.barcode,
          status: item.status,
          device_id: item.device_id
        }),
        signal: controller.signal
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        console.log('Retry successful for scan:', item.id);
        return true;
      } else {
        console.warn('Retry failed with HTTP status:', response.status);
        return false;
      }
    } catch (error) {
      console.warn('Retry failed for scan:', item.id, error.message);
      return false;
    }
  }

  /**
   * Add a listener for queue changes
   * @param {Function} callback - Function to call when queue changes
   */
  addListener(callback) {
    this.listeners.add(callback);
  }

  /**
   * Remove a listener
   * @param {Function} callback - The callback to remove
   */
  removeListener(callback) {
    this.listeners.delete(callback);
  }

  /**
   * Notify all listeners about queue changes
   */
  notifyListeners() {
    const stats = this.getQueueStats();
    this.listeners.forEach(callback => {
      try {
        callback(stats);
      } catch (error) {
        console.error('Error in queue listener:', error);
      }
    });
  }

  /**
   * Check if the system is currently online
   * @returns {boolean} True if online, false otherwise
   */
  isOnline() {
    return navigator.onLine;
  }
}

// Create a singleton instance
const offlineQueue = new OfflineQueueManager();

// Listen for online/offline events
window.addEventListener('online', () => {
  console.log('Network connection restored, starting queue processing');
  offlineQueue.startRetryProcess();
});

window.addEventListener('offline', () => {
  console.log('Network connection lost, stopping queue processing');
  offlineQueue.stopRetryProcess();
});

export default offlineQueue;