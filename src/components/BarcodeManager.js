'use client';

import { useState, useEffect, useRef } from 'react';
import ModulePermissionGuard, { MODULE_PERMISSIONS } from './ModulePermissionGuard';
import offlineQueue from '../lib/offlineQueue';

export default function BarcodeManager({ onBarcodeAdded }) {
  const [barcode, setBarcode] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('已切割'); // 默认状态
  const [recentBarcodes, setRecentBarcodes] = useState([]);
  const [selectedDate, setSelectedDate] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [message, setMessage] = useState({ type: '', text: '' });
  const [loading, setLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false); // 防止重复提交
  const [queueStats, setQueueStats] = useState({ totalItems: 0 }); // 离线队列统计
  const [isOnline, setIsOnline] = useState(navigator.onLine); // 网络状态
  const inputRef = useRef(null);
  const lastSubmissionRef = useRef(null); // 记录最后提交时间

  // 可选择的状态列表
  const statusOptions = [
    '已切割',
    '已清角', 
    '已入库',
    '部分出库',
    '已出库'
  ];

  // 带超时和重试的 fetch 函数
  const fetchWithRetry = async (url, options = {}, maxRetries = 3, timeout = 10000) => {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), timeout);
        
        const response = await fetch(url, {
          ...options,
          signal: controller.signal
        });
        
        clearTimeout(timeoutId);
        
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }
        
        return response;
      } catch (error) {
        console.error(`Fetch attempt ${attempt} failed:`, {
          url,
          error: error.message,
          attempt,
          maxRetries,
          timestamp: new Date().toISOString()
        });
        
        if (attempt === maxRetries) {
          throw error;
        }
        
        // 指数退避：等待时间递增
        const waitTime = Math.min(1000 * Math.pow(2, attempt - 1), 5000);
        await new Promise(resolve => setTimeout(resolve, waitTime));
      }
    }
  };

  // 防抖函数
  const debounce = (func, delay) => {
    let timeoutId;
    return (...args) => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => func.apply(this, args), delay);
    };
  };

  useEffect(() => {
    // 设置默认日期为今天
    const today = new Date().toISOString().split('T')[0];
    setSelectedDate(today);
    
    // 加载最近的条码记录
    fetchRecentBarcodes();
    
    // 聚焦到输入框
    if (inputRef.current) {
      inputRef.current.focus();
    }

    // 初始化离线队列
    offlineQueue.init();
    
    // 监听队列变化
    const handleQueueChange = (stats) => {
      setQueueStats(stats);
    };
    offlineQueue.addListener(handleQueueChange);

    // 监听网络状态变化
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // 清理函数
    return () => {
      offlineQueue.removeListener(handleQueueChange);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // 获取最近的条码记录
  const fetchRecentBarcodes = async () => {
    try {
      const response = await fetchWithRetry('/api/barcodes?action=recent&limit=10');
      const data = await response.json();
      setRecentBarcodes(data);
    } catch (error) {
      console.error('Error fetching recent barcodes:', {
        error: error.message,
        stack: error.stack,
        timestamp: new Date().toISOString(),
        action: 'fetchRecentBarcodes'
      });
    }
  };

  // 添加条码 - 带防抖和重试机制
  const addBarcode = async (e) => {
    e.preventDefault();
    
    if (!barcode.trim()) {
      showMessage('error', '请输入条码');
      return;
    }

    if (!selectedStatus) {
      showMessage('error', '请选择状态');
      return;
    }

    // 防止重复提交 - 检查是否正在提交或距离上次提交时间太短
    const now = Date.now();
    if (isSubmitting) {
      console.warn('Submission blocked: already submitting', {
        barcode: barcode.trim(),
        timestamp: new Date().toISOString()
      });
      return;
    }

    if (lastSubmissionRef.current && (now - lastSubmissionRef.current) < 1000) {
      console.warn('Submission blocked: too frequent', {
        barcode: barcode.trim(),
        timeSinceLastSubmission: now - lastSubmissionRef.current,
        timestamp: new Date().toISOString()
      });
      showMessage('error', '提交过于频繁，请稍后再试');
      return;
    }

    setLoading(true);
    setIsSubmitting(true);
    lastSubmissionRef.current = now;
    
    const submissionData = {
      barcode: barcode.trim(),
      status: selectedStatus,
      timestamp: new Date().toISOString(),
      userAgent: navigator.userAgent
    };

    try {
      console.log('Starting barcode submission:', submissionData);
      
      const response = await fetchWithRetry('/api/barcodes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ 
          barcode: barcode.trim(),
          status: selectedStatus
        }),
      });

      const data = await response.json();

      console.log('Barcode submission successful:', {
        ...submissionData,
        responseData: data,
        success: true
      });

      showMessage('success', `条码添加成功！状态: ${selectedStatus}`);
      setBarcode('');
      fetchRecentBarcodes();
      if (onBarcodeAdded) {
        onBarcodeAdded();
      }
      // 重新聚焦到输入框
      if (inputRef.current) {
        inputRef.current.focus();
      }
    } catch (error) {
      console.error('Barcode submission failed:', {
        ...submissionData,
        error: error.message,
        stack: error.stack,
        success: false
      });
      
      // 将失败的扫描添加到离线队列
      const queueItem = {
        barcode: barcode.trim(),
        status: selectedStatus,
        timestamp: new Date().toISOString(),
        retryCount: 0
      };
      
      offlineQueue.addToQueue(queueItem);
      
      // 根据错误类型显示不同的错误消息
      let errorMessage = '添加失败，已保存到本地队列等待重试';
      if (error.name === 'AbortError') {
        errorMessage = '请求超时，已保存到本地队列等待重试';
      } else if (error.message.includes('HTTP 4')) {
        errorMessage = '请求格式错误，已保存到本地队列等待重试';
      } else if (error.message.includes('HTTP 5')) {
        errorMessage = '服务器错误，已保存到本地队列等待重试';
      } else if (error.message.includes('Failed to fetch')) {
        errorMessage = '网络连接失败，已保存到本地队列等待重试';
      }
      
      showMessage('warning', errorMessage);
      
      // 即使失败也清空输入框，因为已经保存到队列
      setBarcode('');
      if (inputRef.current) {
        inputRef.current.focus();
      }
    } finally {
      setLoading(false);
      // 延迟重置提交状态，防止过于频繁的提交
      setTimeout(() => {
        setIsSubmitting(false);
      }, 1000);
    }
  };

  // 显示消息
  const showMessage = (type, text) => {
    setMessage({ type, text });
    setTimeout(() => setMessage({ type: '', text: '' }), 3000);
  };

  // 查询单日数量
  const queryDateCount = async () => {
    if (!selectedDate) {
      showMessage('error', '请选择日期');
      return;
    }

    try {
      const response = await fetchWithRetry(`/api/barcodes?action=date-count&date=${selectedDate}`);
      const data = await response.json();
      showMessage('info', `${selectedDate} 的扫描数量: ${data.count}`);
    } catch (error) {
      console.error('Error querying date count:', {
        error: error.message,
        stack: error.stack,
        selectedDate,
        timestamp: new Date().toISOString(),
        action: 'queryDateCount'
      });
      showMessage('error', '查询失败，请重试');
    }
  };

  // 查询日期范围数量
  const queryRangeCount = async () => {
    if (!startDate || !endDate) {
      showMessage('error', '请选择开始和结束日期');
      return;
    }

    if (startDate > endDate) {
      showMessage('error', '开始日期不能晚于结束日期');
      return;
    }

    try {
      const response = await fetchWithRetry(`/api/barcodes?action=range-count&startDate=${startDate}&endDate=${endDate}`);
      const data = await response.json();
      showMessage('info', `${startDate} 到 ${endDate} 的扫描数量: ${data.count}`);
    } catch (error) {
      console.error('Error querying range count:', {
        error: error.message,
        stack: error.stack,
        startDate,
        endDate,
        timestamp: new Date().toISOString(),
        action: 'queryRangeCount'
      });
      showMessage('error', '查询失败，请重试');
    }
  };

  // 格式化日期时间
  const formatDateTime = (dateString) => {
    const date = new Date(dateString);
    return date.toLocaleString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  };

  // 获取状态颜色
  const getStatusColor = (status) => {
    const colorMap = {
      '已切割': 'bg-orange-100 text-orange-800',
      '已清角': 'bg-yellow-100 text-yellow-800',
      '已入库': 'bg-green-100 text-green-800',
      '部分出库': 'bg-blue-100 text-blue-800',
      '已出库': 'bg-purple-100 text-purple-800'
    };
    return colorMap[status] || 'bg-gray-100 text-gray-800';
  };

  return (
    <ModulePermissionGuard 
      modulePermission={MODULE_PERMISSIONS.BARCODE_EDIT}
      showFallback={true}
    >
      <div className="bg-white p-3 rounded-lg shadow-lg">
        <h2 className="text-xl font-bold mb-3 text-gray-800">条码数据收集器</h2>

        {/* 消息显示 */}
        {message.text && (
          <div className={`p-3 rounded mb-3 text-sm ${
            message.type === 'success' ? 'bg-green-100 text-green-800' :
            message.type === 'warning' ? 'bg-yellow-100 text-yellow-800' :
            message.type === 'error' ? 'bg-red-100 text-red-800' :
            'bg-blue-100 text-blue-800'
          }`}>
            {message.text}
          </div>
        )}

        {/* 网络状态和队列状态指示器 */}
        <div className="mb-3 flex gap-2 text-xs">
          <div className={`px-2 py-1 rounded flex items-center gap-1 ${
            isOnline ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
          }`}>
            <div className={`w-2 h-2 rounded-full ${
              isOnline ? 'bg-green-500' : 'bg-red-500'
            }`}></div>
            {isOnline ? '在线' : '离线'}
          </div>
          
          {queueStats.totalItems > 0 && (
            <div className="px-2 py-1 rounded bg-yellow-100 text-yellow-800 flex items-center gap-1">
              <div className="w-2 h-2 rounded-full bg-yellow-500"></div>
              队列中: {queueStats.totalItems} 条待重试
            </div>
          )}
        </div>

        {/* 条码输入表单 */}
        <form onSubmit={addBarcode} className="mb-3">
          <div className="space-y-2">
            {/* 条码输入 */}
            <div className="flex gap-2">
              <input
                ref={inputRef}
                type="text"
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
                placeholder="输入条码 (如: Rich-052125-16-04)..."
                className="flex-1 px-3 py-2 text-lg border border-gray-300 rounded focus:outline-none focus:border-blue-500"
                disabled={loading}
              />
            </div>
            
            {/* 状态选择 */}
            <div className="flex gap-2 items-center">
              <label className="text-sm font-medium text-gray-700 min-w-fit">选择状态:</label>
              <select
                value={selectedStatus}
                onChange={(e) => setSelectedStatus(e.target.value)}
                className="flex-1 px-3 py-2 border border-gray-300 rounded focus:outline-none focus:border-blue-500"
                disabled={loading}
              >
                {statusOptions.map(status => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
              <button
                type="submit"
                disabled={loading}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {loading ? '添加中...' : '添加条码'}
              </button>
            </div>
          </div>
        </form>

        {/* 最近扫描记录 */}
        <div className="mb-3">
          <h3 className="text-sm font-semibold mb-2 text-gray-700">最近扫描记录</h3>
          <div className="bg-gray-50 rounded p-2 max-h-32 overflow-y-auto">
            {recentBarcodes.length > 0 ? (
              <ul className="space-y-1">
                {recentBarcodes.map((item, index) => (
                  <li key={item.id} className="text-sm flex items-center justify-between">
                    <div className="flex items-center space-x-2">
                      <span className="font-mono bg-yellow-200 px-1 py-0.5 rounded text-xs">
                        {item.barcode}
                      </span>
                      {item.status && (
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${getStatusColor(item.status)}`}>
                          {item.status}
                        </span>
                      )}
                    </div>
                    <span className="text-gray-600 text-xs">
                      {formatDateTime(item.scannedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-gray-500 text-sm">暂无扫描记录</p>
            )}
          </div>
        </div>

        {/* 日期查询 */}
        <div className="grid md:grid-cols-2 gap-3">
          {/* 单日查询 */}
          <div className="bg-gray-50 p-2 rounded">
            <h4 className="text-sm font-semibold mb-2 text-gray-700">单日查询</h4>
            <div className="flex gap-2">
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:border-blue-500"
              />
              <button
                onClick={queryDateCount}
                className="px-3 py-1 bg-green-600 text-white text-sm font-semibold rounded hover:bg-green-700 transition-colors"
              >
                查询
              </button>
            </div>
          </div>

          {/* 日期范围查询 */}
          <div className="bg-gray-50 p-2 rounded">
            <h4 className="text-sm font-semibold mb-2 text-gray-700">日期范围查询</h4>
            <div className="space-y-2">
              <div className="flex gap-2 items-center">
                <label className="text-xs text-gray-600 w-6">从:</label>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="flex gap-2 items-center">
                <label className="text-xs text-gray-600 w-6">到:</label>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="flex-1 px-2 py-1 text-sm border border-gray-300 rounded focus:outline-none focus:border-blue-500"
                />
              </div>
              <button
                onClick={queryRangeCount}
                className="w-full px-3 py-1 bg-purple-600 text-white text-sm font-semibold rounded hover:bg-purple-700 transition-colors"
              >
                查询范围
              </button>
            </div>
          </div>
        </div>
      </div>
    </ModulePermissionGuard>
  );
}